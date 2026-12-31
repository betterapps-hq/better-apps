import type { FileInfo } from "@better-apps/attachments/client"
import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { useAction } from "../lib/useAction"
import { count } from "../lib/words"
import { useViewer } from "../session/useViewer"
import { changeBrand } from "./brand.functions"
import { findColors } from "./findColors"

interface BrandDraft {
  color: string
  logo: { id: string; url: string; name: string } | null
  logoColors: string[]
}

/** The brand as it's being changed. Forms keep the old one until it's saved. */
export function useBrandDraft(followers: number) {
  const router = useRouter()
  const { organization } = useViewer()
  const { color, logoFileId, logoUrl, logoName, logoColors } = organization
  const saved: BrandDraft = {
    color,
    logo: logoFileId && logoUrl ? { id: logoFileId, url: logoUrl, name: logoName ?? "Your logo" } : null,
    logoColors
  }
  const [changed, setChanged] = useState<BrandDraft | null>(null)
  const { isPending, writeError, run } = useAction()
  const draft = changed ?? saved
  const change = (next: Partial<BrandDraft>) => setChanged((before) => ({ ...(before ?? saved), ...next }))

  /** Shows a new logo, and the first color found in it. */
  async function addLogo({ id, url }: FileInfo, file: File) {
    const found = await findColors(file)
    change({
      logo: { id, url: url ?? URL.createObjectURL(file), name: file.name },
      logoColors: found,
      ...(found[0] ? { color: found[0] } : {})
    })
  }

  async function save() {
    const isSaved = await run(
      () =>
        changeBrand({ data: { color: draft.color, logoFileId: draft.logo?.id ?? null, logoColors: draft.logoColors } }),
      followers === 0
        ? "Saved"
        : `Saved. Your ${followers === 1 ? "form uses" : `${count(followers, "form")} use`} it now.`
    )
    if (isSaved) {
      await router.invalidate({ sync: true })
      // What was changed while it saved isn't saved yet.
      setChanged((now) => (now === changed ? null : now))
    }
  }

  return {
    draft,
    isChanged: draft.color !== saved.color || draft.logo?.id !== saved.logo?.id,
    isSaving: isPending,
    writeError,
    pickColor: (picked: string) => change({ color: picked }),
    addLogo,
    removeLogo: () => change({ logo: null, logoColors: [] }),
    save
  }
}
