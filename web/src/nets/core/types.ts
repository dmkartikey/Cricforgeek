// Shared types for the net analyser. Everything in nets/core is plain TypeScript with no browser APIs,
// so the analysis can be tested in Node with recorded or simulated pose tracks.

/** BlazePose landmark indices (MediaPipe Pose, 33 points). Left and right are the player's own. */
export const LM = {
  nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8,
  lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28,
  lHeel: 29, rHeel: 30, lToe: 31, rToe: 32,
} as const;
export const N_LM = 33;

export type Side = 'L' | 'R';
export const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');

/** One frame from the pose model. Image points are in pixels (y down); world points in metres, hip-centred. */
export type RawFrame = {
  /** Real time in seconds from the start of the clip, after any slow-motion correction. */
  t: number;
  /** 33 × [x px, y px, visibility 0–1]; null when no player was found in this frame. */
  img: Float32Array | null;
  /** 33 × [x, y, z] metres from the pose model's 3D estimate; null with img. */
  world: Float32Array | null;
};

export type RawTrack = {
  frames: RawFrame[];
  /** Frame size in pixels. */
  w: number; h: number;
  /** Frames per second of real time (capture rate, after slow-motion correction). */
  fps: number;
  /** Frames the decoder skipped, if any. */
  dropped: number;
  /** Share of frames with more than one person in view. */
  crowd?: number;
  /** Release frames already found from the arm signature, and how many times slower than life the video plays. */
  releases?: number[];
  slow?: number;
  /** Where the track sits in the video: analysis time t is video second t0 + t / scale. */
  video?: { t0: number; scale: number };
  /**
   * Camera offset per frame, 2 per frame [dx, dy] in source pixels: the running sum of the frame-to-frame
   * picture shift since the first frame read. Positive dx means the picture content (the background) has
   * moved right, so a point fixed on the ground that was at image x0 in the first frame is at x0 + dx.
   * Whole-pixel steps of a 96 × 54 copy, so about w / 96 pixels per step. Absent from older recordings.
   */
  cam?: Float32Array;
  /** How much the picture changed from the previous frame, one per frame (mean change of 0–255 colour values on a 32 × 18 thumbnail); a camera cut scores high. */
  cut?: Float32Array;
};

export type Role = 'bowl' | 'bat';
/**
 * side: the camera is square to the pitch (from point, cover, square leg or mid-wicket for a batter,
 *       or level with the crease for a bowler).
 * front: looking down the pitch at the player's face (bowler's end for a batter, batter's end for a bowler).
 * behind: looking down the pitch at the player's back (keeper's end for a batter, behind the run-up for a bowler).
 */
export type View = 'side' | 'front' | 'behind';

export type Confidence = 'high' | 'medium' | 'low';

export type Metric = {
  key: string;
  label: string;
  value: number;
  /** Shown to the player, already formatted with its unit. */
  text: string;
  unit?: string;
  conf: Confidence;
  /** Why this confidence: the weakest link (fps, visibility, camera angle). */
  confWhy?: string;
  /** Time (s) of the frame the number was read from, for the evidence still. */
  at?: number;
  /** Plain-English meaning of the number. */
  help: string;
  /** Rough band from published research or coaching practice, for the scale bar. */
  band?: { lo: number; hi: number; label: string };
};

export type Event = { key: string; label: string; t: number; i: number };

export type Finding = {
  id: string;
  level: 'good' | 'watch' | 'fix' | 'safety';
  title: string;
  detail: string;
  /** Metric keys this rests on. */
  basis: string[];
  at?: number;
  drill?: string;
};

export type Rep = {
  /** 1-based number in the clip. */
  n: number;
  events: Event[];
  /** Which stretch of the session it is in (index into the session's tracks). */
  seg?: number;
  metrics: Metric[];
  /** Kind of shot or delivery read from the movement, if one could be read. */
  kind?: string;
  /** Measurements this clip could not support, with the reason, shown in place of a number. */
  missing?: { key: string; label: string; why: string }[];
  /** Bowling: whether release was seen in the arm or estimated from the front-foot landing. */
  releaseFrom?: 'arm' | 'stride';
};

export type Quality = {
  fps: number;
  /** Share of frames with the player found. */
  found: number;
  /** Median visibility of the joints the analysis leans on. */
  vis: number;
  /** Player height as a share of frame height. */
  size: number;
  issues: string[];
  grade: Confidence;
};

export type Analysis = {
  role: Role;
  view: View;
  viewAuto: boolean;
  hand: 'R' | 'L';
  handAuto: boolean;
  quality: Quality;
  reps: Rep[];
  /** Mean and spread of each metric across reps, when there are two or more. */
  consistency: { key: string; label: string; mean: number; sd: number; text: string; n: number }[];
  findings: Finding[];
  /** Metres per stature unit, when the player gave a height. */
  heightM?: number;
};
