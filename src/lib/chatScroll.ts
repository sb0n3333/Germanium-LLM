/// Chat scroll follow state, ported from opencode's timeline
/// (`packages/app/src/session/timeline/machine.ts`).
///
/// The view follows the newest content until the reader's own input moves it
/// away: wheel up, a scroll key, a drag on the scrollbar or a finger dragging
/// the content down. Content growing under the viewport never detaches it, and
/// simply resting near the bottom does not re-attach it either — the reader has
/// to arrive at the end.

/// Distance from the bottom that counts as "at the end". Deliberately tight: a
/// collapse clamps exactly to the end, while a one-pixel nudge upward is a
/// deliberate move away from it.
export const END_EPSILON = 0.5;

/// Chrome rounds scrollHeight and clientHeight to whole pixels but scrolls in
/// zoomed ones, so under page zoom the furthest offset it reaches can sit up to
/// 4px short of scrollHeight - clientHeight.
export const ZOOM_SLACK = 4;

/// A scroll range at or below this does not overflow.
export const MIN_OVERFLOW = 1;

/// A reader-scroll this far from the top loads the next older page.
export const HISTORY_SCROLL_THRESHOLD = 200;

/// The reader's contact with the timeline. A held pointer or a finger is what
/// separates the reader's own upward scroll from the layout compensating a size
/// change.
export type FollowGesture = "pointer" | "touch";

export type FollowState =
  | { readonly type: "following"; readonly gesture?: FollowGesture }
  | {
      readonly type: "detached";
      readonly gesture?: FollowGesture;
      readonly endPending: boolean;
    };

export type FollowEvent =
  /// A programmatic scroll to the end, or returning to it by a button.
  | { readonly type: "follow" }
  /// Navigation or selection that must keep the view where it is.
  | { readonly type: "detach" }
  /// Wheel, scroll key or page. Only an upward one over overflowing content
  /// stops following.
  | { readonly type: "scroll.intent"; readonly upward: boolean; readonly overflow: boolean }
  | { readonly type: "pointer.down" }
  /// The pointer is released or cancelled. A touch's pointerup also lands here,
  /// so it ends only a pointer gesture.
  | { readonly type: "pointer.up" }
  /// The view lost the reader's contact without a release (window blur,
  /// hidden document, deactivation): a held pointer or finger ends.
  | { readonly type: "contact.lost" }
  | { readonly type: "touch.start"; readonly nested: boolean }
  /// The finger drags the content downward, revealing earlier messages.
  | { readonly type: "touch.drag"; readonly overflow: boolean }
  | { readonly type: "touch.end" }
  | {
      readonly type: "scroll";
      readonly scrollTop: number;
      readonly previousTop: number;
      readonly maxScroll: number;
      readonly previousMaxScroll: number;
    }
  /// The scroll came to rest. `atReachableEnd` is probed only when
  /// `needsEndProbe` asks for it.
  | { readonly type: "scroll.settled"; readonly atReachableEnd: boolean };

const FOLLOWING: FollowState = Object.freeze({ type: "following" });

const DETACHED: FollowState = Object.freeze({ type: "detached", endPending: false });

export const CONTACT_LOST_EVENT: FollowEvent = Object.freeze({ type: "contact.lost" });

export const FOLLOW_EVENT: FollowEvent = Object.freeze({ type: "follow" });

export const DETACH_EVENT: FollowEvent = Object.freeze({ type: "detach" });

export function createFollowState(): FollowState {
  return FOLLOWING;
}

export function isFollowing(state: FollowState) {
  return state.type === "following";
}

/// Whether a touch finger is still down on the timeline.
export function isTouchHeld(state: FollowState) {
  return state.gesture === "touch";
}

/// Probing the zoomed end writes scrollTop, so it waits for a settled scroll
/// and a lifted finger.
export function needsEndProbe(state: FollowState) {
  return state.type === "detached" && state.endPending && state.gesture !== "touch";
}

// Returns the same state when nothing changes, so a steady scroll writes no
// state update.
export function transitionFollow(state: FollowState, event: FollowEvent): FollowState {
  if (event.type === "follow") {
    if (state.type === "detached") return following(contact(state.gesture));
    return state.type === "following" ? withGesture(state, contact(state.gesture)) : state;
  }

  if (event.type === "detach")
    return state.type === "detached" ? state : detached(state.gesture, false);

  if (event.type === "scroll.intent")
    return event.upward && event.overflow && state.type !== "detached"
      ? detached(state.gesture, false)
      : state;

  if (event.type === "pointer.down")
    return state.gesture === "touch" ? state : withGesture(state, "pointer");

  if (event.type === "pointer.up")
    return state.gesture === "pointer" ? withGesture(state, undefined) : state;

  if (event.type === "contact.lost") return withGesture(state, undefined);

  if (event.type === "touch.start")
    return withGesture(state, event.nested ? undefined : "touch");

  // A nested scrollport owns its drag. If it chains into the timeline, the
  // timeline's own upward scroll detaches.
  if (event.type === "touch.drag")
    return state.type !== "detached" && state.gesture === "touch" && event.overflow
      ? detached("touch", false)
      : state;

  if (event.type === "touch.end")
    return state.gesture === "touch" ? withGesture(state, undefined) : state;

  if (event.type === "scroll") return scrolled(state, event);

  return settled(state, event.atReachableEnd);
}

// Following resumes by arriving at the end, either by scrolling there or by
// content shrinking under a viewport that was already there. Merely resting
// near the end is not enough, otherwise a later scroll would overwrite an
// upward intent expressed a pixel short of the bottom.
function scrolled(
  state: FollowState,
  event: Extract<FollowEvent, { type: "scroll" }>,
): FollowState {
  const arrived =
    event.scrollTop > event.previousTop + END_EPSILON ||
    event.maxScroll < event.previousMaxScroll;
  const movedUp = event.scrollTop < event.previousTop - END_EPSILON;

  const atEnd =
    (event.maxScroll <= MIN_OVERFLOW && event.previousMaxScroll > MIN_OVERFLOW) ||
    (arrived && event.maxScroll - event.scrollTop <= END_EPSILON);

  // Upward input is the one intent geometry cannot recover: a held pointer or
  // finger moving the view up is the reader's, while an upward shift without
  // one is the layout compensating a size change.
  if (state.type !== "detached")
    return !atEnd && movedUp && state.gesture ? detached(state.gesture, false) : state;

  if (atEnd) return following(state.gesture);

  // Probing the zoomed end now would cancel a scroll still in motion, so it
  // waits for the scroll to settle.
  const endPending =
    arrived && event.maxScroll - event.scrollTop <= ZOOM_SLACK && !(movedUp && state.gesture)
      ? true
      : event.scrollTop < event.previousTop
        ? false
        : state.endPending;

  return endPending === state.endPending ? state : detached(state.gesture, endPending);
}

function settled(state: FollowState, atReachableEnd: boolean): FollowState {
  if (state.gesture === "touch") return state;
  if (state.type !== "detached" || !state.endPending) return withGesture(state, state.gesture);

  return atReachableEnd
    ? following(contact(state.gesture))
    : detached(state.gesture, false);
}

function following(gesture: FollowGesture | undefined): FollowState {
  return gesture ? { type: "following", gesture } : FOLLOWING;
}

function detached(
  gesture: FollowGesture | undefined,
  endPending: boolean,
): FollowState {
  return gesture || endPending ? { type: "detached", gesture, endPending } : DETACHED;
}

function withGesture(
  state: FollowState,
  gesture: FollowGesture | undefined,
): FollowState {
  if (state.gesture === gesture) return state;
  if (state.type === "following") return following(gesture);
  return detached(gesture, state.endPending);
}

// Keeps a gesture only while the reader is still in contact.
function contact(gesture: FollowGesture | undefined) {
  return gesture;
}
