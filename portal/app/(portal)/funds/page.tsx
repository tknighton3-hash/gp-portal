import { redirect } from "next/navigation";

// The "Raising now" tab was removed; old links land on the GPs list.
export default function FundsPage() {
  redirect("/firms");
}
