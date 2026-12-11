import { redirect } from "next/navigation"

// Routines are gone from Ghost's interface; old links land on the main screen
export default function Page() {
  redirect("/")
}
