import { getClientIp, rateLimit } from "@/lib/rate-limit"

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site" || !req.headers.get("content-type")?.startsWith("application/json")) return new Response(null,{status:403})
  if (!rateLimit("campaign:"+getClientIp(req)).success) return new Response(null,{status:429})
  const size = Number(req.headers.get("content-length"))
  if (!size || size > 200) return new Response(null,{status:413})
  const {offer, placement, action} = await req.json().catch(()=>null) ?? {}
  const valid = ["promotion","package","advertiser"].includes(offer)
    && ["home","dashboard","services"].includes(placement)
    && (offer === "advertiser" ? placement === "services" && ["message","click"].includes(action)
      : ["view","click"].includes(action))
  if (!valid) return new Response(null,{status:400})
  console.info("LeWheelCampaign",JSON.stringify({offer,placement,action,industry:"auto"}))
  return new Response(null,{status:204})
}
