export const STEPS = [
  { id: "straight", say: "Look straight at the camera" },
  { id: "left", say: "Slowly turn your head to your left" },
  { id: "right", say: "Now turn your head to your right" },
  { id: "closer", say: "Look straight again, and move closer" },
];

export const LIMITS = {
  straightYaw: 0.07,
  turnedYaw: 0.13,
  closerGrowth: 1.3,
  closerYaw: 0.12,
  minWidth: 0.18,
  holdFrames: 3,
};

export function poseOf(points, imageWidth) {
  const rightJaw = points[0];
  const leftJaw = points[16];
  const nose = points[30];
  const faceWidth = leftJaw.x - rightJaw.x;
  if (!(faceWidth > 0)) return null;
  const middle = (rightJaw.x + leftJaw.x) / 2;
  return { yaw: (nose.x - middle) / faceWidth, width: faceWidth / imageWidth };
}

export function matches(stepId, pose, baseline) {
  if (!pose) return false;
  switch (stepId) {
    case "straight":
      return Math.abs(pose.yaw) <= LIMITS.straightYaw && pose.width >= LIMITS.minWidth;
    case "left":
      return pose.yaw >= LIMITS.turnedYaw;
    case "right":
      return pose.yaw <= -LIMITS.turnedYaw;
    case "closer":
      return Boolean(baseline) && pose.width >= baseline.width * LIMITS.closerGrowth &&
        Math.abs(pose.yaw) <= LIMITS.closerYaw;
    default:
      return false;
  }
}

export function hintFor(stepId, pose, baseline) {
  if (!pose) return "We can't see your face. Face the camera, in good light.";
  if (stepId === "straight") {
    if (pose.width < LIMITS.minWidth) return "Come a little closer to the camera.";
    return "Look straight at the camera.";
  }
  if (stepId === "left") return pose.yaw < 0 ? "That's your right. Turn the other way." : "Keep turning to your left.";
  if (stepId === "right") return pose.yaw > 0 ? "That's your left. Turn the other way." : "Keep turning to your right.";
  if (stepId === "closer") {
    if (Math.abs(pose.yaw) > LIMITS.closerYaw) return "Look straight at the camera.";
    return "Move closer, until your face fills more of the frame.";
  }
  return "";
}

export function createTracker() {
  let index = 0;
  let streak = 0;
  let baseline = null;
  return {
    get step() { return STEPS[index] || null; },
    get finished() { return index >= STEPS.length; },
    get baseline() { return baseline; },
    feed(pose) {
      const step = STEPS[index];
      if (!step) return { finished: true };
      if (matches(step.id, pose, baseline)) {
        streak += 1;
        if (streak >= LIMITS.holdFrames) {
          if (step.id === "straight") baseline = pose;
          index += 1;
          streak = 0;
          return { done: step.id, hint: "" };
        }
        return { hint: "Hold it..." };
      }
      streak = 0;
      return { hint: hintFor(step.id, pose, baseline) };
    },
  };
}
