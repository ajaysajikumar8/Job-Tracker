// Invented notices, each pair labelled by whether a person would call it the same opening. The labels
// are the truth the matcher is measured against: do not change one to improve a score.

type Notice = [organization: string | null, title: string, deadlineOn: string | null];
export type LabelledPair = { note: string; duplicate: boolean; a: Notice; b: Notice };

const same = (note: string, a: Notice, b: Notice): LabelledPair => ({
  note,
  duplicate: true,
  a,
  b,
});
const different = (note: string, a: Notice, b: Notice): LabelledPair => ({
  note,
  duplicate: false,
  a,
  b,
});

const NPSC = "Northvale Public Service Commission";
const WATER = "Northvale Water Board";
const LABS = "Quillon Labs";
const D1 = "2027-03-15";

export const LABELLED_PAIRS: LabelledPair[] = [
  same("copied word for word", [NPSC, "Junior Accountant", D1], [NPSC, "Junior Accountant", D1]),
  same(
    "company suffixes",
    ["Quillon Labs Pvt. Ltd.", "Backend Developer", D1],
    ["Quillon Labs Private Limited", "Backend Developer", D1],
  ),
  same("word order", [LABS, "Engineer, Backend", D1], [LABS, "Backend Engineer", D1]),
  same("one last date missing", [WATER, "Pump Operator", D1], [WATER, "Pump Operator", null]),
  same("no last dates", [LABS, "Product Designer", null], [LABS, "Product Designer", null]),
  same("extended by 5 days", [WATER, "Pharmacist", D1], [WATER, "Pharmacist", "2027-03-20"]),
  same("extended by 20 days", [NPSC, "Statistician", D1], [NPSC, "Statistician", "2027-04-04"]),
  same(
    "an extra word in the title",
    [NPSC, "Junior Accountant", D1],
    [NPSC, "Junior Accountant Recruitment", D1],
  ),
  same(
    "brackets and a dash",
    [WATER, "Staff Nurse - Grade II", D1],
    [WATER, "Staff Nurse (Grade II)", D1],
  ),
  same("short form of senior", [LABS, "Sr. Data Analyst", D1], [LABS, "Senior Data Analyst", D1]),
  same(
    "typo in the organisation",
    [NPSC, "Librarian", D1],
    ["Northvale Public Service Commision", "Librarian", D1],
  ),
  same("leading article", [`The ${WATER}`, "Lab Technician", D1], [WATER, "Lab Technician", D1]),
  same(
    "year on one side only",
    [NPSC, "Clerk Recruitment 2027", D1],
    [NPSC, "Clerk Recruitment", D1],
  ),
  same(
    "discipline on one side only",
    [WATER, "Junior Engineer (Civil)", D1],
    [WATER, "Junior Engineer", D1],
  ),
  same("plural", [WATER, "Meter Reader Posts", D1], [WATER, "Meter Reader Post", D1]),
  same("hyphenated word", [LABS, "Back-end Developer", D1], [LABS, "Backend Developer", D1]),
  same(
    "country added to the company",
    [LABS, "QA Engineer", D1],
    ["Quillon Labs India", "QA Engineer", D1],
  ),
  same(
    "advertising words in the title",
    [NPSC, "Apply Online for Forest Guard Posts", D1],
    [NPSC, "Forest Guard", D1],
  ),
  same(
    "organisation as initials",
    ["NPSC", "Veterinary Officer", D1],
    [NPSC, "Veterinary Officer", D1],
  ),
  same(
    "organisation not read",
    [null, "Fisheries Inspector", D1],
    [NPSC, "Fisheries Inspector", D1],
  ),
  same(
    "Hindi notice",
    ["उत्तर घाटी जल बोर्ड", "कनिष्ठ सहायक", D1],
    ["उत्तर घाटी जल बोर्ड", "कनिष्ठ सहायक भर्ती", D1],
  ),
  same(
    "same discipline in brackets",
    [NPSC, "Assistant Professor (Physics)", D1],
    [NPSC, "Assistant Professor (Physics)", "2027-03-16"],
  ),

  different("another role", [WATER, "Staff Nurse", D1], [WATER, "Pharmacist", D1]),
  different("analyst and engineer", [LABS, "Data Analyst", D1], [LABS, "Data Engineer", D1]),
  different(
    "backend and frontend",
    [LABS, "Backend Developer", D1],
    [LABS, "Frontend Developer", D1],
  ),
  different(
    "accountant and assistant",
    [NPSC, "Junior Accountant", D1],
    [NPSC, "Junior Assistant", D1],
  ),
  different("junior and senior", [LABS, "Junior Developer", D1], [LABS, "Senior Developer", D1]),
  different("senior added", [LABS, "Product Manager", D1], [LABS, "Senior Product Manager", D1]),
  different(
    "assistant and deputy",
    [NPSC, "Assistant Director", D1],
    [NPSC, "Deputy Director", D1],
  ),
  different("roman grades", [WATER, "Engineer Grade I", D1], [WATER, "Engineer Grade II", D1]),
  different("letter groups", [NPSC, "Officer Group A", D1], [NPSC, "Officer Group B", D1]),
  different(
    "bracketed discipline",
    [WATER, "Junior Engineer (Civil)", D1],
    [WATER, "Junior Engineer (Electrical)", D1],
  ),
  different(
    "discipline without brackets",
    [WATER, "Junior Engineer Civil", D1],
    [WATER, "Junior Engineer Electrical", D1],
  ),
  different(
    "discipline in a long title",
    [NPSC, "Assistant Professor in Department of Civil Engineering", D1],
    [NPSC, "Assistant Professor in Department of Mechanical Engineering", D1],
  ),
  different("post codes", [NPSC, "Clerk Post Code 0123", D1], [NPSC, "Clerk Post Code 0456", D1]),
  different(
    "different years",
    [NPSC, "Constable Recruitment 2026", null],
    [NPSC, "Constable Recruitment 2027", null],
  ),
  different(
    "advertisement numbers",
    [WATER, "Clerk Advt 12/2027", D1],
    [WATER, "Clerk Advt 13/2027", D1],
  ),
  different("repost two months later", [WATER, "Driver", D1], [WATER, "Driver", "2027-05-20"]),
  different(
    "same post, another state commission",
    [NPSC, "Assistant Engineer", D1],
    ["Eastmere Public Service Commission", "Assistant Engineer", D1],
  ),
  different(
    "same post, the union commission",
    [NPSC, "Assistant Engineer", D1],
    ["Union Public Service Commission", "Assistant Engineer", "2027-03-18"],
  ),
  different(
    "regional boards of two cities",
    ["Regional Recruitment Board Northvale", "Station Clerk", D1],
    ["Regional Recruitment Board Eastmere", "Station Clerk", D1],
  ),
  different(
    "banks that differ by a direction",
    ["Northern Valley Bank", "Probationary Officer", D1],
    ["Southern Valley Bank", "Probationary Officer", D1],
  ),
  different("another water board", [WATER, "Clerk", D1], ["Eastmere Water Board", "Clerk", D1]),
  different(
    "companies sharing a name",
    [LABS, "Designer", D1],
    ["Quillon Systems", "Designer", D1],
  ),
  // Short names, where the words every such body shares outweigh the one that tells them apart.
  different(
    "two public service commissions",
    ["Ora Public Service Commission", "Assistant Engineer", D1],
    ["Vel Public Service Commission", "Assistant Engineer", D1],
  ),
  different(
    "two staff selection commissions",
    ["Ora Staff Selection Commission", "Stenographer", D1],
    ["Vel Staff Selection Commission", "Stenographer", D1],
  ),
  different(
    "two electricity boards",
    ["Ora State Electricity Board", "Lineman", D1],
    ["Vel State Electricity Board", "Lineman", D1],
  ),
  different(
    "two selection boards with long shared names",
    ["Northvale Subordinate Services Selection Board", "Revenue Clerk", D1],
    ["Eastmere Subordinate Services Selection Board", "Revenue Clerk", D1],
  ),
  different(
    "numbered districts",
    ["District 12 Service Commission", "Peon", D1],
    ["District 13 Service Commission", "Peon", D1],
  ),
];
