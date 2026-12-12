import {
    citationsRecordedFrame,
    isRecordingCitations,
    recordingCitationsFrame,
} from "@mike/client";
import type { AssistantEvent } from "@/app/components/shared/types";

export type CitationsRecordedEvent = Extract<
    AssistantEvent,
    { type: "citations_recorded" }
>;

/** The step a citations_recorded_start frame opens, until its result arrives. */
export const recordingCitationsEvent = (): CitationsRecordedEvent =>
    recordingCitationsFrame() as CitationsRecordedEvent;

/** A citations_recorded frame as an event, keeping only well-formed fields. */
export const citationsRecordedEvent = (
    data: Record<string, unknown>,
): CitationsRecordedEvent => citationsRecordedFrame(data) as CitationsRecordedEvent;

export { isRecordingCitations };

/** A numeric ref belongs to the latest top-level call that recorded it.
 * Nested runs number their own refs; their events never enter this map. */
export function currentCitationSteps(events: readonly AssistantEvent[]) {
    const owners = new Map<number, CitationsRecordedEvent>();
    for (const event of events) {
        if (event.type !== "citations_recorded") continue;
        if (event.isStreaming) return new Map<number, CitationsRecordedEvent>();
        for (const ref of event.removed_refs ?? []) owners.delete(ref);
        for (const ref of event.refs) owners.set(ref, event);
    }
    return owners;
}
