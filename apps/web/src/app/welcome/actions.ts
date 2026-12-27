"use server";

import { redirect } from "next/navigation";
import { storeKeyConfirmed } from "../../db/repositories/bound";
import { assertWritable } from "../../write-guard";

export async function confirmKeySaved() {
  assertWritable();
  await storeKeyConfirmed();
  redirect("/dashboard");
}
