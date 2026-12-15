import { AskPage } from "@/components/ask-page";

export const dynamic = "force-dynamic";

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  return <AskPage host="bitbucket" {...props} />;
}
