import { loadClipTokenCreatedAt } from "../../../../db/repositories/bound";
import { ClipperPairing } from "../clipper-pairing";
import { LoadError } from "../load-error";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "Browser clipper · Settings · Job Application Tracker" };

export default function ClipperPage() {
  return (
    <SettingsPage
      title="Browser clipper"
      description="Pair the Chrome extension so a job on any web page can be clipped into your Backlog."
      demoNote="The demo accepts no clips."
    >
      <Clipper />
    </SettingsPage>
  );
}

async function Clipper() {
  let createdAt: number | null;
  try {
    createdAt = await loadClipTokenCreatedAt();
  } catch {
    return <LoadError>The pairing status could not be read.</LoadError>;
  }
  return (
    <ClipperPairing
      pairedSince={createdAt === null ? null : new Date(createdAt).toLocaleDateString()}
    />
  );
}
