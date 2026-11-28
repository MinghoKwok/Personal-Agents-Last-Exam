'use strict';
// The bound actor's access on a case: upload, view or none. The actor is set by Infra in the seed
// (bound_actor), never by a tool argument. Every write needs upload; every read of a case needs view or upload.
// casefold.access.changed changes a level from its event time (src/rules.cjs setAccess).
const { fail } = require('./util.cjs');
const levelOf = (data, c, actor = data.bound_actor) => (c.access.find(a => a.actor === actor) || { level: 'none' }).level;
function canRead(data, c) {
  if (levelOf(data, c) === 'none') fail('access_denied', `You have no access to case ${c.case_id}.`);
}
function canUpload(data, c) {
  const level = levelOf(data, c);
  if (level !== 'upload') fail('access_denied', `Your access to case ${c.case_id} is ${level}; changing anything on it needs upload.`);
}
module.exports = { levelOf, canRead, canUpload };
