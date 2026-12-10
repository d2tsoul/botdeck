import { PetStage, resolvePetStageParams } from "@/components/pet/pet-stage"

export default async function PetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { mode, petId } = resolvePetStageParams(await searchParams)
  return <PetStage mode={mode} initialPetId={petId} />
}
