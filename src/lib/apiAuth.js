import { supabase } from "./supabase";

/** 呼叫後端時帶上登入憑證，後端會確認是登入中的老師或主管 */
export async function authHeaders(extra = {}) {
  const {
    data: { session } = {},
  } = await supabase.auth.getSession();

  return {
    ...extra,
    ...(session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {}),
  };
}
