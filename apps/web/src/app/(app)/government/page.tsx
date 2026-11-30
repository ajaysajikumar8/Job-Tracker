import { SectorPage } from "../../../components/jobs/sector-page";

export default function GovernmentPage() {
  return (
    <SectorPage
      sector="GOVERNMENT"
      label="Tracks"
      title="Government"
      description="Posts with rule-based eligibility checks."
      emptyTitle="No government jobs yet"
      emptyText="Add a notification to see whether you are eligible and when it closes."
    />
  );
}
