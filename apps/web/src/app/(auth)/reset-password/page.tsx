"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { Button, Field, Input, Notice } from "@/components/ui";
import { ApiError, sendJson } from "@/lib/api";
import { resetSchema } from "@/schemas/forms";

function ResetInner() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const invite = params.get("invite") === "1";
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema), defaultValues: { password: "", confirm: "" } });
  const e = form.formState.errors;

  const onSubmit = form.handleSubmit(async ({ password }) => {
    setError(null);
    try {
      await sendJson("POST", "/auth/reset-password", { token, password });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Request failed.");
    }
  });

  if (!token) return <Notice tone="bad">This link is invalid. Request a new one from the <Link className="text-accent" href="/forgot-password">reset page</Link>.</Notice>;
  if (done) return (<><h1 className="text-[28px] font-medium">Password set</h1><Button asChild className="mt-6"><Link href="/login">Sign in</Link></Button></>);
  return (
    <>
      <h1 className="text-[28px] font-medium">{invite ? "Accept invitation" : "Choose a new password"}</h1>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {error && <Notice tone="bad">{error}</Notice>}
        <Field label="New password" htmlFor="password" error={e.password?.message} hint="At least 12 characters with letters and numbers.">
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!e.password} {...form.register("password")} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={e.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!e.confirm} {...form.register("confirm")} />
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Save password</Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><ResetInner /></Suspense>;
}
