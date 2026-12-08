"use server";

import { redirect } from "next/navigation";
import { loginSchema } from "@/features/auth/schema";
import { getUserAccess } from "@/lib/auth/access";
import { createClient } from "@/lib/supabase/server";

export type LoginActionState = { error: string | null };

export async function loginAction(
  _previousState: LoginActionState,
  formData: FormData,
): Promise<LoginActionState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: "Enter a valid email and password." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: "Email or password is incorrect." };

  const access = await getUserAccess();
  if (!access) {
    await supabase.auth.signOut();
    return { error: "Your account does not have active pharmacy access. Contact an owner." };
  }

  redirect("/dashboard");
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
