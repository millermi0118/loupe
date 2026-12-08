// Shot categories: close-up, half body, full body, side profile, group, scene.
// Estimated on the device from the face detector (face size in the frame, head turn, number of
// faces). When Claude has looked at a frame, its classification is used instead.

export const SHOTS = ['close_up', 'half_body', 'full_body', 'side_profile', 'group', 'scene'];

const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);

export function localShot(s) {
  const faces = Array.isArray(s.faces) && s.faces.length ? s.faces
    : s.face?.boxes?.length ? s.face.boxes.map((box) => ({ box }))
    : s.faces == null && s.feat?.faceBox ? [{ box: s.feat.faceBox }] : [];
  if (!faces.length) return 'scene';
  const sorted = faces.slice().sort((a, b) => area(b.box) - area(a.box));
  const main = sorted[0];
  // two or more faces of comparable size: the people are the subject together
  if (sorted.filter((f) => area(f.box) > 0.35 * area(main.box)).length >= 2) return 'group';
  if (Math.abs(main.yaw ?? 0) > 0.35) return 'side_profile';
  const h = main.box[3] - main.box[1]; // forehead-to-chin height as a share of the frame
  return h > 0.26 ? 'close_up' : h > 0.1 ? 'half_body' : 'full_body';
}

// Claude's answer wins once it exists.
export const shotOf = (s) => s.judge?.shot || s.shotLocal || null;
export const shotSource = (s) => (s.judge?.shot ? 'claude' : s.shotLocal ? 'local' : null);
