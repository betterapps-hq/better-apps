import { shortLinksRepository } from "../repositories"
import { useSpace } from "../spaces/useSpace"
import { spaceSubject } from "../subjects"

/** Loads the space's links again, after the server gave some of them a new address. */
export function useReloadLinks() {
  const { id } = useSpace()
  const { refetch } = shortLinksRepository.useListLinks(spaceSubject(id), { enabled: false })
  return async () => {
    try {
      await refetch({ throwOnError: true, cancelRefetch: false })
    } catch (error) {
      // The invite says itself that its link didn't load.
      console.error(error)
    }
  }
}
