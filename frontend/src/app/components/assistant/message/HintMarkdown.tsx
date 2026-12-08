import ReactMarkdown from "react-markdown";
import { withSafeMarkdownImages } from "@mike/ui";

/**
 * A training hint, drawn as Markdown with the same safe renderer as the
 * answers (images never load on their own: see `withSafeMarkdownImages`). A
 * model writes bold and lists even when asked not to; the pupil sees them
 * formatted, never as asterisks.
 */
export function HintMarkdown({ text }: { text: string }) {
    return (
        <ReactMarkdown components={withSafeMarkdownImages()}>
            {text}
        </ReactMarkdown>
    );
}
