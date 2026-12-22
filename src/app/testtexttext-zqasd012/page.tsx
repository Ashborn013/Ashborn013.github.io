import type { Metadata } from "next";
import CollaborativeEditor from "./CollaborativeEditor";

export const metadata: Metadata = {
  title: "Shared Notes | ashborn013",
  description: "Real-time collaborative text editor.",
};

export default function TestTextPage() {
  return <CollaborativeEditor />;
}
