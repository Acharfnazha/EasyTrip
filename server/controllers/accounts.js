import * as User from "../models/user.js";
import * as IdDocument from "../models/id-document.js";
import { checkRoleChange } from "../validators/admin.js";
import { hasErrors, readPositiveInt, readText } from "../validators/common.js";
import { deleteSelfie } from "../utils/selfie.js";
import { deleteDocumentPhoto } from "../utils/document-photo.js";
import { audit } from "../utils/audit.js";

async function readOtherUser(req, res, action) {
  const id = readPositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: "The user id must be a whole number of 1 or more." });
    return undefined;
  }
  if (id === req.user.user_id) {
    res.status(409).json({ error: `You can't ${action} your own account. Ask another admin.` });
    return undefined;
  }
  const user = await User.findById(id);
  if (!user) res.status(404).json({ error: "This account does not exist (it may have been deleted)." });
  return user;
}

export async function changeRole(req, res) {
  const { data, errors } = checkRoleChange(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "This role can't be chosen.", fields: errors });
  const user = await readOtherUser(req, res, "change the role of");
  if (!user) return;
  const name = (user.first_name + " " + user.last_name).trim();
  if (user.role === data.role) return res.json({ message: `${name} already has this role.` });
  if (data.role === "admin" && (!user.email_verified_at || user.status !== "active")) {
    return res.status(409).json({ error: "Only an active account with a verified email can become an admin." });
  }
  await User.setRole(user.user_id, data.role);
  await User.endSessions(user.user_id, "");
  await audit(req, "account.role_changed", "user", user.user_id, { from: user.role, to: data.role });
  res.json({ message: `${name} is now ${data.role === "admin" ? "an admin" : data.role === "provider" ? "a provider account" : "a customer"}. They were logged out and must log in again.` });
}

export async function changeStatus(req, res) {
  const status = readText(req.body && req.body.status);
  const reason = readText(req.body && req.body.reason).replace(/\s+/g, " ");
  if (!["active", "suspended"].includes(status)) return res.status(400).json({ error: "status must be active or suspended." });
  if (status === "suspended" && !reason) return res.status(400).json({ error: "Write the reason for the suspension.", fields: { reason: "Required." } });
  if (reason.length > 255) return res.status(400).json({ error: "The reason must be 255 characters or fewer." });
  const user = await readOtherUser(req, res, "suspend");
  if (!user) return;
  if (status === "suspended" && user.role === "admin" && (await User.countActiveAdmins()) <= 1) {
    return res.status(409).json({ error: "This is the last active admin." });
  }
  await User.setStatus(user.user_id, status, status === "suspended" ? reason : null);
  if (status === "suspended") await User.endSessions(user.user_id, "");
  await audit(req, status === "suspended" ? "account.suspended" : "account.reactivated", "user", user.user_id, { reason: reason || null });
  const name = (user.first_name + " " + user.last_name).trim();
  res.json({ message: status === "suspended" ? `${name}'s account is suspended and was logged out everywhere.` : `${name}'s account is active again.` });
}

export async function deleteAccount(req, res) {
  const user = await readOtherUser(req, res, "delete");
  if (!user) return;
  if (await User.hasFinancialRecords(user.user_id)) {
    return res.status(409).json({ error: "This account has wallet transactions or invoices, which must be kept for the financial records. Suspend it instead." });
  }
  const document = await IdDocument.findByUserId(user.user_id);
  try {
    await User.deleteById(user.user_id);
  } catch (error) {
    if (error.code === "ER_ROW_IS_REFERENCED_2") {
      return res.status(409).json({ error: "This account has listings or financial records that must be kept. Suspend it instead." });
    }
    throw error;
  }
  if (document) {
    deleteSelfie(document.selfie_file);
    deleteDocumentPhoto(document.document_file);
    deleteDocumentPhoto(document.document_back_file);
  }
  await User.endSessions(user.user_id, "");
  await audit(req, "account.deleted", "user", user.user_id, { email: user.email });
  const name = (user.first_name + " " + user.last_name).trim();
  res.json({ message: `${name}'s account was deleted, with its bookings, tickets, wallet history and identity document. Their contact messages stay in the inbox.` });
}
