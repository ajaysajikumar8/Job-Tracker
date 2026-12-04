import { describe, expect, it } from "vitest";
import { isoDeadline, textDeadline } from "./dates";

describe("isoDeadline", () => {
  it("keeps a date, and a time written without a zone", () => {
    expect(isoDeadline("2027-03-15", "UTC")).toEqual({ deadline_on: "2027-03-15" });
    expect(isoDeadline("2027-03-15T17:00", "Asia/Kolkata")).toEqual({
      deadline_on: "2027-03-15",
      deadline_time: "17:00",
    });
  });

  it("converts an instant to the given zone, across midnight", () => {
    expect(isoDeadline("2027-03-15T20:00:00Z", "Asia/Kolkata")).toEqual({
      deadline_on: "2027-03-16",
      deadline_time: "01:30",
    });
    expect(isoDeadline("2027-03-15T00:30:00+0530", "UTC")).toEqual({
      deadline_on: "2027-03-14",
      deadline_time: "19:00",
    });
  });

  it.each(["", "soon", "2027-02-30", "15/03/2027", 5, null])("ignores %j", (value) => {
    expect(isoDeadline(value, "UTC")).toBeUndefined();
  });
});

describe("textDeadline", () => {
  it.each([
    "Last date: 05/03/2027",
    "Last date to apply online is 5.3.2027",
    "LAST DATE FOR SUBMISSION OF APPLICATION - 05-03-2027",
    "Last date of receipt of applications: 5th March, 2027",
    "Closing date: 5 Mar 2027",
    "Apply by March 5, 2027",
    "Apply on or before 2027-03-05",
    "Application deadline | Mar. 5 2027",
  ])("reads %s", (text) => {
    expect(textDeadline(text)).toEqual({ deadline_on: "2027-03-05" });
  });

  it.each([
    "Last date for payment of fee: 07/03/2027",
    "Date of examination: 12/06/2027",
    "Opening date: 01/02/2027",
    "Last date: 31/02/2027",
    "The last date will be announced. Posted 05/03/2027",
    "Closing date: 3 April 2027. Closing date: 20 April 2027.",
  ])("takes nothing from %s", (text) => {
    expect(textDeadline(text)).toBeUndefined();
  });
});
