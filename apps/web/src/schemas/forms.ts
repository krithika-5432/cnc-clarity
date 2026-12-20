import { z } from "zod";

const password = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(128, "Use at most 128 characters.")
  .regex(/[A-Za-z]/, "Include at least one letter.")
  .regex(/\d/, "Include at least one number.");

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email.").email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  remember: z.boolean(),
});
export type LoginForm = z.infer<typeof loginSchema>;

export const registerSchema = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name.").max(200),
    email: z.string().trim().email("Enter a valid email address."),
    password,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match." });
export type RegisterForm = z.infer<typeof registerSchema>;

export const forgotSchema = z.object({ email: z.string().trim().email("Enter a valid email address.") });

export const resetSchema = z
  .object({ password, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match." });

export const changePasswordSchema = z
  .object({ current_password: z.string().min(1, "Enter your current password."), new_password: password, confirm: z.string() })
  .refine((v) => v.new_password === v.confirm, { path: ["confirm"], message: "Passwords do not match." });

export const diagnoseSchema = z.object({
  machine_id: z.string().optional(),
  machine_type: z.string().max(80).optional(),
  controller_brand: z.enum(["FANUC", "Siemens", "Mitsubishi"], { message: "Select a controller manufacturer." }),
  controller_series: z.string().max(80).optional(),
  alarm_code: z
    .string()
    .trim()
    .min(1, "Enter the alarm code.")
    .max(40)
    .regex(/^[A-Za-z0-9 ._/-]+$/, "Use letters, numbers, spaces, dots, slashes or hyphens only."),
  description: z.string().max(1000).optional(),
});
export type DiagnoseForm = z.infer<typeof diagnoseSchema>;

export const saveOutcomeSchema = z.object({
  resolved: z.enum(["yes", "no"]),
  severity: z.enum(["critical", "high", "medium", "low"]),
  troubleshooting_notes: z.string().max(8000).optional(),
  resolution: z.string().max(8000).optional(),
  root_cause: z.string().max(4000).optional(),
  downtime_minutes: z.string().regex(/^\d*$/, "Enter whole minutes.").optional(),
  machine_id: z.string().optional(),
});
export type SaveOutcomeForm = z.infer<typeof saveOutcomeSchema>;

export const machineSchema = z.object({
  machine_name: z.string().trim().min(1, "Required").max(120),
  machine_code: z.string().trim().min(1, "Required").max(40).regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, dot, dash, underscore."),
  machine_type: z.string().trim().min(1, "Required").max(80),
  controller_brand: z.enum(["FANUC", "Siemens", "Mitsubishi"]),
  controller_series: z.string().trim().min(1, "Required").max(80),
  location: z.string().max(120).optional(),
});
