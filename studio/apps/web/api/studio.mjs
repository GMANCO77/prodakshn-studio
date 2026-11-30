import { dispatch } from '../server/dispatch.mjs'
import { supabase } from '../server/supabase.mjs'

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const rewritten = url.searchParams.get('studioPath')
    if (rewritten !== null) {
      url.pathname = '/api/v1/' + rewritten
      url.searchParams.delete('studioPath')
      request = new Request(url, request)
    }
    return dispatch(request, supabase())
  }
}
