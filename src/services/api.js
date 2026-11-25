// API facade used by every screen.
//
// Today each call runs the workflow engine against the in-browser store.
// To connect the real backend, replace the body of each function with a
// fetch() to the DMS workflow service (which applies the same rules and
// writes to the Utility Network through ArcGIS feature services in a branch
// version). The screens only depend on these function signatures.

import { transact, getState, resetDemoData } from "../data/store.js";
import * as wf from "./workflow.js";

const latency = (ms = 180) => new Promise((r) => setTimeout(r, ms));

async function run(fn) {
  await latency();
  return transact(fn);
}

export const api = {
  // operator requests
  submitReservation: (user, input) => run((d) => wf.submitReservation(d, user, input)),
  submitAccessRequest: (user, input) => run((d) => wf.submitAccessRequest(d, user, input)),
  resubmitRequest: (user, id, input) => run((d) => wf.resubmitRequest(d, user, id, input)),
  cancelRequest: (user, id, reason) => run((d) => wf.cancelRequest(d, user, id, { reason })),
  submitCompletionNotice: (user, id, payload) => run((d) => wf.submitCompletionNotice(d, user, id, payload)),
  requestChange: (user, id, payload) => run((d) => wf.requestChange(d, user, id, payload)),
  reportBlockage: (user, payload) => run((d) => wf.reportBlockage(d, user, payload)),
  addComment: (user, id, text) => run((d) => wf.addComment(d, user, id, text)),
  addAttachment: (user, id, file) => run((d) => wf.addAttachment(d, user, id, file)),

  // CRA review
  startReview: (user, id) => run((d) => wf.startReview(d, user, id)),
  setRequestLock: (user, id, locked) => run((d) => wf.setRequestLock(d, user, id, locked)),
  decide: (user, id, payload) => run((d) => wf.decide(d, user, id, payload)),
  bulkAction: (user, ids, payload) => run((d) => wf.bulkAction(d, user, ids, payload)),
  verifyCompletion: (user, id, payload) => run((d) => wf.verifyCompletion(d, user, id, payload)),
  closeRequest: (user, id, payload) => run((d) => wf.closeRequest(d, user, id, payload)),
  decideChange: (user, id, payload) => run((d) => wf.decideChange(d, user, id, payload)),
  resolveBlockage: (user, id, payload) => run((d) => wf.resolveBlockage(d, user, id, payload)),
  setAssetLock: (user, assetId, locked) => run((d) => wf.setAssetLock(d, user, assetId, locked)),
  reviewChecks: (id) => wf.reviewChecks(getState(), id),

  // infrastructure lifecycle
  importDesign: (user, payload) => run((d) => wf.importDesign(d, user, payload)),
  submitConstructionUpdate: (user, woId, payload) => run((d) => wf.submitConstructionUpdate(d, user, woId, payload)),
  reviewConstructionUpdate: (user, woId, updId, approve, remarks) => run((d) => wf.reviewConstructionUpdate(d, user, woId, updId, approve, remarks)),
  uploadAsBuilt: (user, woId, payload) => run((d) => wf.uploadAsBuilt(d, user, woId, payload)),
  transitionWorkOrder: (user, woId, stage, remarks) => run((d) => wf.transitionWorkOrder(d, user, woId, stage, remarks)),

  // inspections
  createInspection: (user, payload) => run((d) => wf.createInspection(d, user, payload)),
  assignInspection: (user, id, assigneeId) => run((d) => wf.assignInspection(d, user, id, assigneeId)),
  recordInspection: (user, id, payload) => run((d) => wf.recordInspection(d, user, id, payload)),
  closeInspection: (user, id, remarks) => run((d) => wf.closeInspection(d, user, id, remarks)),

  // administration
  saveRules: (user, rules) => run((d) => wf.saveRules(d, user, rules)),
  saveUser: (user, u) => run((d) => wf.saveUser(d, user, u)),
  setUserActive: (user, id, active) => run((d) => wf.setUserActive(d, user, id, active)),
  resetUserPassword: (user, id) => run((d) => wf.resetUserPassword(d, user, id)),
  broadcast: (user, payload) => run((d) => wf.broadcast(d, user, payload)),
  setMaintenance: (user, m) => run((d) => wf.setMaintenance(d, user, m)),
  saveTemplates: (user, t, s) => run((d) => wf.saveTemplates(d, user, t, s)),
  runDataImport: (user, payload) => run((d) => wf.runDataImport(d, user, payload)),

  // notifications & session
  markNotificationsRead: (user, ids) =>
    run((d) => {
      for (const n of d.notifications) if (ids.includes(n.id) && !n.readBy.includes(user.id)) n.readBy.push(user.id);
    }),
  logAuth: (user, action) => run((d) => wf.audit(d, user, action, "Session", user.id, "")),
  resetDemoData: async () => {
    await latency(50);
    resetDemoData();
  },
};

export { WorkflowError } from "./workflow.js";
