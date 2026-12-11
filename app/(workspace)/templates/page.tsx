import { redirect } from "next/navigation"

// Templates are gone from Ghost; old links land on the main screen
export default function Page() {
  redirect("/")
}
