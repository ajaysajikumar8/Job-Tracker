import { AiSettings } from "../../../../components/ai-settings";
import { loadAiConfigView, loadEmbeddingStatus } from "../../../../db/repositories/bound";
import { LoadError } from "../load-error";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "AI · Settings · Job Application Tracker" };

export default function AiPage() {
  return (
    <SettingsPage
      title="AI"
      description="Optional. Choose where text is read and matched, and what may leave this computer."
      demoNote="The demo makes no AI calls."
    >
      <Ai />
    </SettingsPage>
  );
}

async function Ai() {
  let view: Awaited<ReturnType<typeof loadAiConfigView>>;
  let embeddings: Awaited<ReturnType<typeof loadEmbeddingStatus>>;
  try {
    [view, embeddings] = await Promise.all([loadAiConfigView(), loadEmbeddingStatus()]);
  } catch {
    return <LoadError>The AI settings could not be read.</LoadError>;
  }
  return <AiSettings key={JSON.stringify(view)} view={view} embeddings={embeddings} />;
}
