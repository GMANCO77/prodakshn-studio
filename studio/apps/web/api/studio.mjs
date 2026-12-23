import { dispatch } from '../server/dispatch.mjs'
import { supabase } from '../server/supabase.mjs'
import { gatewayCredits } from '../server/gateway.mjs'
import { withApiDiagnostics } from '../server/diagnostics.mjs'

const handle = withApiDiagnostics((request, observe, correlate) =>
  dispatch(request, { ...supabase(process.env, fetch, observe), credits: () => gatewayCredits(request, process.env, fetch, observe) },
    process.env, correlate))

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const rewritten = url.searchParams.get('studioPath')
    if (rewritten !== null) {
      url.pathname = '/api/v1/' + rewritten
      url.searchParams.delete('studioPath')
      request = new Request(url, request)
    }
    return handle(request)
  }
}
