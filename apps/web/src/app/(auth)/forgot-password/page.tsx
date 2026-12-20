"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { Button, Field, Input, Notice } from "@/components/ui";
import { ApiError, sendJson } from "@/lib/api";
import { forgotSchema } from "@/schemas/forms";

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof forgotSchema>>({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const r = await sendJson<{ message: string }>("POST", "/auth/forgot-password", values);
      setSent(r.message);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Request failed.");
    }
  });

  return (
    <>
      <h1 className="text-[28px] font-medium">Reset password</h1>
      <p className="mt-1 text-sm text-muted">Enter your account email. If it exists, a single-use link valid for 30 minutes is sent.</p>
      {sent ? (
        <div className="mt-8 space-y-4"><Notice tone="ok">{sent}</Notice><Link href="/login" className="text-sm text-accent hover:underline">Back to sign in</Link></div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
          {error && <Notice tone="bad">{error}</Notice>}
          <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="email" aria-invalid={!!form.formState.errors.email} {...form.register("email")} />
          </Field>
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Send reset link</Button>
          <Link href="/login" className="block text-sm text-accent hover:underline">Back to sign in</Link>
        </form>
      )}
    </>
  );
}
