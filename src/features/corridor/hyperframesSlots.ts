import type { HyperFramesMediaSlot } from './types';

/**
 * HyperFrames Media-Production Layer (Placeholder Registry)
 *
 * HyperFrames is maintained as a separate media-production layer for rendered
 * cinematic video sequences (intro, food, apartment walkthroughs, transitions).
 * - Does NOT invent HyperFrames SDK/package APIs.
 * - Does NOT fabricate video URLs, stock footage, or autoplay audio.
 * - Each slot gracefully reports `status: 'unconfigured'` until a verified
 *   rendered video asset URL is supplied by the property media pipeline.
 */
export function buildHyperFramesSlots(
  heroPosterUrl?: string | null
): Record<HyperFramesMediaSlot['id'], HyperFramesMediaSlot> {
  return {
    intro: {
      id: 'intro',
      kind: 'homepage_intro',
      label: 'Westview Arrival Sequence',
      videoUrl: null,
      posterUrl: heroPosterUrl || null,
      status: 'unconfigured',
      notes: 'Reserved for HyperFrames-rendered arrival sequence (muted, user-initiated).',
    },
    restaurant: {
      id: 'restaurant',
      kind: 'restaurant_sequence',
      label: 'Culinary & Drinks Showcase',
      videoUrl: null,
      posterUrl: null,
      status: 'unconfigured',
      notes: 'Reserved for HyperFrames-rendered restaurant & beverage sequence.',
    },
    walkthrough: {
      id: 'walkthrough',
      kind: 'apartment_walkthrough',
      label: 'Residence Walkthrough Film',
      videoUrl: null,
      posterUrl: null,
      status: 'unconfigured',
      notes: 'Reserved for HyperFrames-rendered interior walkthrough video per apartment.',
    },
    transition: {
      id: 'transition',
      kind: 'scene_transition',
      label: 'Architectural Scene Transition',
      videoUrl: null,
      posterUrl: null,
      status: 'unconfigured',
      notes: 'Reserved for HyperFrames-rendered corridor-to-residence transition clip.',
    },
  };
}
