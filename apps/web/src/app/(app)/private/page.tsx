import { SectorPage } from "../../../components/jobs/sector-page";

export default function PrivatePage() {
  return (
    <SectorPage
      sector="PRIVATE"
      label="Tracks"
      title="Private / IT"
      description="Roles from companies, tracked through each stage."
      emptyTitle="No private roles yet"
      emptyText="Add a role to track it from discovery to offer."
    />
  );
}
