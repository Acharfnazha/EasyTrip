import config from "../config.js";
import { faceModelsAvailable, detectFaces, embed, cosine, yaw, MATCH_THRESHOLD } from "./face/face.js";

export const STRONG_MATCH = 0.6;
const TURN = 0.12;
const STRAIGHT = 0.1;
const CLOSER = 1.15;

export function biometricProviderName() {
  if (config.identity.biometricProvider === "none") return "none";
  return faceModelsAvailable() ? "local" : "none";
}

export function biometricProviderConfigured() {
  return biometricProviderName() === "local";
}

async function mainFace(buffer) {
  const faces = await detectFaces(buffer);
  if (faces.length === 0) return { faces };
  return { faces, face: faces[0], embedding: await embed(buffer, faces[0]) };
}

async function verifyMovements(frames, selfieEmbedding) {
  const steps = ["straight", "left", "right", "closer"];
  if (!steps.every((step) => frames[step])) {
    return { result: "not_evaluated", detail: "The selfie was uploaded without the camera movement check." };
  }
  const found = {};
  for (const step of steps) {
    const reading = await mainFace(frames[step]);
    if (!reading.face) return { result: "fail", detail: `No face was found in the "${step}" photo of the movement check.` };
    found[step] = { yaw: yaw(reading.face), width: reading.face.w, embedding: reading.embedding };
  }
  const problems = [];
  const sameAs = (a, b) => cosine(a, b) >= MATCH_THRESHOLD;
  for (const step of steps.slice(1)) {
    if (!sameAs(found[step].embedding, found.straight.embedding)) problems.push(`the "${step}" photo shows another face than the "straight" one`);
  }
  if (selfieEmbedding && !sameAs(found.straight.embedding, selfieEmbedding)) problems.push("the selfie shows another face than the movement photos");
  if (Math.abs(found.straight.yaw) > STRAIGHT * 1.5) problems.push("the face is not straight in the \"straight\" photo");
  const turns = [found.left.yaw, found.right.yaw];
  if (!(Math.abs(turns[0]) >= TURN && Math.abs(turns[1]) >= TURN && Math.sign(turns[0]) !== Math.sign(turns[1]))) {
    problems.push("the left and right photos don't show a real head turn to each side");
  }
  if (found.closer.width < found.straight.width * CLOSER) problems.push("the face is not bigger in the \"closer\" photo");
  const measures = {
    yaw: Object.fromEntries(steps.map((step) => [step, Math.round(found[step].yaw * 100) / 100])),
    closerRatio: Math.round((found.closer.width / found.straight.width) * 100) / 100,
  };
  return problems.length
    ? { result: "fail", detail: `Movement check not confirmed on the server: ${problems.join("; ")}.`, measures }
    : { result: "pass", detail: "The four movement photos show the same face turning left and right and coming closer (verified on the server). This does not rule out a video replay or a mask.", measures };
}

export async function compareFaces(document, photos) {
  const provider = biometricProviderName();
  if (provider === "none") {
    return {
      provider, result: "not_evaluated",
      reason: "The local face models are not installed (npm run models), so the selfie was not compared with the document automatically.",
      liveness: { result: "not_evaluated", detail: "Face models not installed." },
    };
  }
  const selfie = photos.selfie ? await mainFace(photos.selfie) : { faces: [] };
  const liveness = await verifyMovements(photos.frames || {}, selfie.embedding);
  if (!photos.documentPhoto) {
    return { provider, result: "not_evaluated", reason: "There is no document photo to compare the selfie with.", liveness };
  }
  if (!selfie.face) return { provider, result: "fail", reason: "No face was found in the selfie.", liveness };
  const doc = await mainFace(photos.documentPhoto);
  if (!doc.face) return { provider, result: "not_evaluated", reason: "No face portrait was found on the document photo.", liveness };

  const score = cosine(doc.embedding, selfie.embedding);
  let heldDocument = null;
  if (selfie.faces.length > 1) {
    const held = await embed(photos.selfie, selfie.faces[1]);
    heldDocument = cosine(held, doc.embedding);
  }
  const result = score >= STRONG_MATCH ? "pass" : score >= MATCH_THRESHOLD ? "inconclusive" : "fail";
  const words = { pass: "The selfie strongly matches the document portrait", inconclusive: "The face match is inconclusive", fail: "The selfie does not match the document portrait" };
  return {
    provider,
    result,
    score,
    threshold: { strong: STRONG_MATCH, published: MATCH_THRESHOLD },
    heldDocumentScore: heldDocument,
    reason: `${words[result]} (similarity ${score}; levels not yet calibrated on real documents).`,
    liveness,
  };
}
