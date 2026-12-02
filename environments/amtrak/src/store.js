// Run state: creation from a fixture, reset, snapshot/restore and optional persistence.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { searchRuns } from './data.js';
import { classFares } from './pricing.js';
import { purchase, cancelConfirm } from './booking.js';
import { settleRewards } from './rewards.js';
import { UserError } from './util.js';

const FIXTURE_DIR = new URL('../fixtures/', import.meta.url);

export function listFixtures() {
  return readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
}

export function loadFixture(name) {
  const file = new URL(`${name}.json`, FIXTURE_DIR);
  if (!/^[\w-]+$/.test(name) || !existsSync(file)) throw new UserError(`Unknown fixture "${name}".`, 'unknown_fixture', 404);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function pickRun(state, spec) {
  const runs = searchRuns(spec.from, spec.to, spec.date);
  const hit = runs.find(({ run, seg }) =>
    (!spec.train || run.no === String(spec.train)) &&
    (!spec.route || run.route === spec.route) &&
    (!spec.after || seg.depLocal.slice(11) >= spec.after) &&
    !!classFares(state, run, spec.cls, spec.from, spec.to)?.options.find((o) => o.fare === spec.fare && o.available));
  if (!hit) throw new Error(`fixture: no train for ${JSON.stringify(spec)}`);
  return hit.run.id;
}

export function buildState(fixtureName = 'default', seed) {
  const fx = loadFixture(fixtureName);
  const state = {
    fixture: fixtureName,
    seed: String(seed ?? fx.seed ?? 'amtrak'),
    clock: fx.bootstrapClock || fx.clock,
    counter: 0,
    usedCodes: {},
    users: {},
    vouchers: {},
    reservations: {},
    emails: [],
    runEvents: {},
    eventLog: [],
  };
  for (const u of fx.users) {
    state.users[u.id] = {
      ...u,
      rewards: {
        number: u.rewards.number,
        tier: u.rewards.tier || 'Member',
        tqp: u.rewards.tqp || 0,
        points: u.rewards.points,
        memberSince: u.rewards.memberSince || null,
        coupons: (u.rewards.coupons || []).map((c) => ({ status: 'available', usedOn: null, issuedAt: state.clock, ...c })),
        yearly: null,
        activity: [{ at: state.clock, points: u.rewards.points, desc: 'Opening balance', balance: u.rewards.points }],
      },
      cards: u.cards.map((c) => ({ ...c, transactions: [] })),
      travelers: u.travelers || [],
    };
  }
  for (const v of fx.vouchers || []) {
    state.vouchers[v.code] = { ...v, originalCents: v.balanceCents, history: [{ at: state.clock, cents: v.balanceCents, desc: v.source, resId: null }] };
  }
  // replay bootstrap actions so existing trips, charges, points and emails are consistent
  const refs = {};
  for (const step of fx.bootstrap || []) {
    state.clock = step.at;
    const user = state.users[step.user];
    if (step.book) {
      const order = structuredClone(step.book);
      order.legs = order.legs.map((l) => ({ ...l, runId: l.runId || pickRun(state, l) }));
      const res = purchase(state, user, order);
      refs[step.ref || res.id] = res.id;
    } else if (step.cancel) {
      cancelConfirm(state, user, refs[step.cancel.ref], step.cancel.legs, step.cancel.option);
    }
  }
  state.clock = fx.clock;
  settleRewards(state);
  state.fixtureRefs = refs;
  return state;
}

export class Store {
  constructor({ fixture = 'default', seed, file } = {}) {
    this.file = file || null;
    if (this.file && existsSync(this.file)) this.state = JSON.parse(readFileSync(this.file, 'utf8'));
    else this.state = buildState(fixture, seed);
    this.listeners = [];
  }
  reset({ fixture, seed } = {}) {
    this.state = buildState(fixture || this.state.fixture || 'default', seed);
    this.save();
    this.listeners.forEach((f) => f());
    return this.state;
  }
  restore(snapshot) {
    if (!snapshot || !snapshot.users || !snapshot.reservations) throw new UserError('Snapshot is not a valid state export.', 'invalid_snapshot');
    this.state = structuredClone(snapshot);
    this.save();
    this.listeners.forEach((f) => f());
  }
  snapshot() {
    return structuredClone(this.state);
  }
  // Run a write; roll back if it throws so failed requests never leave partial state.
  write(fn) {
    const backup = structuredClone(this.state);
    try {
      const out = fn(this.state);
      this.save();
      return out;
    } catch (e) {
      this.state = backup;
      throw e;
    }
  }
  save() {
    if (this.file) writeFileSync(this.file, JSON.stringify(this.state));
  }
  onReset(f) {
    this.listeners.push(f);
  }
}
