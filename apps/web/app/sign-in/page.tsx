import { redirect } from "next/navigation";
import { webAccount } from "../auth";
import { SignInForm } from "./form";

const messages = {
  canceled: "Sign-in canceled. You can try again.",
  expired: "This sign-in attempt expired. Please try again.",
  failed: "Google sign-in couldn’t be completed. Please try again.",
  unavailable: "Google sign-in is temporarily unavailable.",
} as const;

export default async function SignInPage({ searchParams }: {
  searchParams: Promise<{ result?: string | string[] }>;
}) {
  const { result } = await searchParams;
  const message = typeof result === "string" && Object.hasOwn(messages, result)
    ? messages[result as keyof typeof messages]
    : undefined;
  if (!message && await webAccount()) redirect("/");
  return <SignInForm message={message} />;
}
