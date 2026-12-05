import { requireAdmin } from '../../utils/auth'
import { openStudioSignIn } from '../../utils/studio'

/** Opens Studio on the automation's own Chrome profile: Tim signs in once, then closes the window. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  openStudioSignIn()
  return { ok: true }
})
