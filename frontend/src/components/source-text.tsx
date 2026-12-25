import { ExternalLink } from "lucide-react";

// Only link the workspace's own menu images in read-only excerpts. Keep the
// original text in drafts, editable sources and messages awaiting approval.
const menuLink =
  /(?:^|(?<=\s))(https:\/\/top2lowcode\.io\.vn\/media\/hien-menu-[a-f0-9]{10}\.png)(?=$|\s|[.,!?)]+(?:\s|$))/;

export function SourceText({ text }: { text?: string | null }) {
  return text?.split(menuLink).map((part, index) =>
    index % 2 === 0 ? (
      part
    ) : (
      <a key={index} href={part} target="_blank" rel="noopener noreferrer">
        Xem ảnh thực đơn <ExternalLink size={14} aria-hidden />
      </a>
    ),
  );
}
