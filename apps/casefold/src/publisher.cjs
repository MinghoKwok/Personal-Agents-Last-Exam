'use strict';
// App-owned outbound adapter for the optional Mail notices (plan section 3: Mail 1.3.0, send-only, Mail's own
// receive declaration channel.email, urn:pale:email-message:2, mail.receive_notification). Infra supplies two
// trusted clients: an Infra connection to this Casefold instance and a Messaging connection fixed to Casefold as
// publisher. Neither is given to the Agent. Reading through the Infra snapshot keeps these reads out of the
// Agent's audit.
//
// What it sends (decisions 55 to 57): one channel.email message per notice, addressed to the notice's recipient
// (the account owner, as a person_ref; Infra's binding and grant pick the Mail account), with the notice's frozen
// title, body and time and nothing else. A notice withheld under access none (decision 33) therefore reaches Mail
// with its withheld text only; the envelope names the notice ID, never the record that queued it. The Messaging
// request ID is the notice ID, so a retry of the same notice is recognised by Messaging, and the CloudEvents ID is
// derived from it, so Messaging's (source, id) key and the receiver event ID are stable too.
//
// Once (decision 56): only pending_delivery notices are published, and Infra records each result on the notice
// with casefold.notice.delivery_recorded (event ID dlv-<notice ID>), which Casefold accepts once per notice. A
// committed, rejected, unknown or halted result is recorded and that notice is never published again by this
// adapter; an unknown or halted result stops the run (Messaging's rule), so later notices stay pending for
// reconciliation. A result Infra refuses to record also stops the run and is reported as an error. If a
// publish committed but its result was not recorded (the adapter stopped in between), the next run
// republishes the same request ID and Messaging returns the original receipt (duplicate: true), which is then
// recorded; Mail gets no second message.
//
// Casefold's commit of the record, Messaging's committed receipt from Mail and any business confirmation are
// separate; a notice has no business confirmation.
const APP = 'casefold';
const pending = data => data.outbox.filter(n => n.status === 'pending_delivery');
const requestId = n => n.notice_id;

// Mail's receiver-owned channel.email message, built only from the frozen notice. Messaging fingerprints the whole
// message, so every attempt for one notice sends identical bytes.
function message(data, n) {
  return {
    specversion: '1.0', id: `${APP}-${n.notice_id}`, source: `urn:pale:app:${APP}:account:${encodeURIComponent(data.account_id)}`,
    type: 'org.pale.mail.notification.v1', time: n.created_at, datacontenttype: 'application/json',
    dataschema: 'urn:pale:email-payload:1', subject: n.notice_id,
    data: {
      channel: 'channel.email', recipient: { kind: 'person_ref', id: n.recipient_person_id },
      source_object: { app_id: APP, account_id: data.account_id, object_type: 'notice', object_id: n.notice_id },
      content: { title: n.title, body: { format: 'text/plain', text: n.body }, asset_ids: [] }, extensions: []
    }
  };
}

// The payload of casefold.notice.delivery_recorded for one Messaging receipt.
function result(n, receipt) {
  const known = ['committed', 'rejected', 'unknown', 'halted'].includes(receipt.status) ? receipt.status : 'unknown';
  const committed = known === 'committed';
  return {
    notice_id: n.notice_id, result: known, code: committed ? null : (receipt.code || 'no_code'),
    router_event_id: receipt.event_id || null, target: committed && receipt.target ? { app_id: receipt.target.app_id, account_id: receipt.target.account_id } : null,
    duplicate: committed && receipt.duplicate === true
  };
}

// Results that stop the run (decision 56): Messaging may have changed Mail, so later notices stay pending for
// reconciliation. A receipt status this adapter does not know is recorded as unknown and stops the run too.
const STOPS = ['unknown', 'halted'];

// Publish every pending notice once, in outbox order, and record each result on Casefold. Returns one entry
// per publish attempt. `only` limits the run to some notice IDs (the demonstrations use it). The run stops after
// an unknown or halted result (whether Messaging said so or this adapter mapped the receipt to it), after a
// receipt with stop_run, and when Infra refuses to record a result: that entry carries `error` (the refusal) and
// the notice stays pending_delivery, so the caller must reconcile it before the next run.
async function deliver({ infra, router, only = null }) {
  const out = [];
  const data = (await infra.call('env.snapshot')).snapshot.data;
  for (const n of pending(data).filter(x => !only || only.includes(x.notice_id))) {
    const receipt = await router.call('router.publish', { request_id: requestId(n), message: message(data, n) });
    // A run Messaging already halted attempted nothing: record nothing, keep the notice pending, stop.
    if (receipt.status === 'halted' && receipt.code === 'run_halted') { out.push({ notice_id: n.notice_id, receipt, recorded: null }); break; }
    const payload = result(n, receipt);
    const current = await infra.call('env.snapshot');
    const recorded = await infra.call('env.apply_event', { expected_version: current.version, event: {
      event_id: `dlv-${n.notice_id}`, at: current.snapshot.virtual_now, operation: `${APP}.notice.delivery_recorded`, payload } });
    const entry = { notice_id: n.notice_id, receipt, payload, recorded: recorded.status, version: recorded.version || null };
    out.push(entry);
    if (recorded.status !== 'committed') {
      entry.error = { code: recorded.code || recorded.status || 'not_recorded', message: recorded.message || `Infra did not record the ${payload.result} result of ${n.notice_id}.` };
      break;
    }
    if (receipt.stop_run || STOPS.includes(payload.result)) break;
  }
  return out;
}

module.exports = { pending, message, result, deliver, requestId };
