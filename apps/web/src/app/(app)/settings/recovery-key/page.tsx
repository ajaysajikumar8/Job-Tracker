import { RecoveryKey } from "../../../../components/recovery-key";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "Recovery key · Settings · Job Application Tracker" };

export default function RecoveryKeyPage() {
  return (
    <SettingsPage
      title="Recovery key"
      description="Encrypts your database and your backups. Keep a copy outside this computer: without it, nothing can be recovered."
      demoNote="The demo has no recovery key."
    >
      <RecoveryKey />
    </SettingsPage>
  );
}
