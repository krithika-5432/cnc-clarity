"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";

import { Button, Field, Input, Notice } from "@/components/ui";
import { ApiError, sendJson } from "@/lib/api";
import { safeNext } from "@/lib/utils";
import { loginSchema, type LoginForm } from "@/schemas/forms";

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<LoginForm>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "", remember: false } });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await sendJson("POST", "/auth/login", values);
      qc.clear();
      router.replace(safeNext(params.get("next")));
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        const wait = (e.details as { retry_after?: number } | undefined)?.retry_after;
        setError(`${e.message}${wait ? ` Try again in about ${Math.ceil(wait / 60)} minute(s).` : ""}`);
      } else if (e instanceof ApiError && e.status === 401) {
        setError("Invalid email or password.");
      } else {
        setError(e instanceof ApiError ? e.message : "Sign-in failed.");
      }
    }
  });

  return (
    <>
      <h1 className="text-[28px] font-medium">Sign in</h1>
      <p className="mt-1 text-sm text-muted">Use your CNC Clarity account.</p>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {error && <Notice tone="bad">{error}</Notice>}
        <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" aria-invalid={!!form.formState.errors.email} {...form.register("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={form.formState.errors.password?.message}>
          <div className="relative">
            <Input id="password" type={show ? "text" : "password"} autoComplete="current-password" aria-invalid={!!form.formState.errors.password} className="pr-10" {...form.register("password")} />
            <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-fg" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </Field>
        <div className="flex items-center justify-between text-sm">
          <label className="flex items-center gap-2 text-muted">
            <input type="checkbox" className="h-4 w-4 accent-[#c44d20]" {...form.register("remember")} /> Remember me
          </label>
          <Link href="/forgot-password" className="text-accent hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Sign In</Button>
      </form>
      <p className="mt-6 text-sm text-muted">No account? <Link href="/register" className="text-accent hover:underline">Create one</Link></p>
    </>
  );
}

export default function LoginPage() {
  return <Suspense><LoginInner /></Suspense>;
}
