"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { Button, Field, Input, Notice } from "@/components/ui";
import { ApiError, sendJson } from "@/lib/api";
import { registerSchema, type RegisterForm } from "@/schemas/forms";

export default function RegisterPage() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RegisterForm>({ resolver: zodResolver(registerSchema), defaultValues: { full_name: "", email: "", password: "", confirm: "" } });
  const e = form.formState.errors;

  const onSubmit = form.handleSubmit(async ({ full_name, email, password }) => {
    setError(null);
    try {
      // Role is never sent: the server assigns the safe default role.
      await sendJson("POST", "/auth/register", { full_name, email, password });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed.");
    }
  });

  if (done) {
    return (
      <>
        <h1 className="text-[28px] font-medium">Account created</h1>
        <p className="mt-2 text-sm text-muted">Your account has viewer access. An administrator can grant additional permissions.</p>
        <Button asChild className="mt-6"><Link href="/login">Sign in</Link></Button>
      </>
    );
  }
  return (
    <>
      <h1 className="text-[28px] font-medium">Create account</h1>
      <p className="mt-1 text-sm text-muted">New accounts start with viewer access.</p>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {error && <Notice tone="bad">{error}</Notice>}
        <Field label="Full Name" htmlFor="full_name" error={e.full_name?.message}>
          <Input id="full_name" autoComplete="name" aria-invalid={!!e.full_name} {...form.register("full_name")} />
        </Field>
        <Field label="Email" htmlFor="email" error={e.email?.message}>
          <Input id="email" type="email" autoComplete="email" aria-invalid={!!e.email} {...form.register("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={e.password?.message} hint="At least 12 characters with letters and numbers.">
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!e.password} {...form.register("password")} />
        </Field>
        <Field label="Confirm Password" htmlFor="confirm" error={e.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!e.confirm} {...form.register("confirm")} />
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Create account</Button>
      </form>
      <p className="mt-6 text-sm text-muted">Already registered? <Link href="/login" className="text-accent hover:underline">Sign in</Link></p>
    </>
  );
}
