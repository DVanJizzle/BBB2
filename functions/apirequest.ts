const bandcampHeaders = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://bandcamp.com/",
};

function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message, upstreamStatus: status }), {
    // pass 404 through so the client can tell "profile not found" from "Bandcamp unreachable"
    status: status === 404 ? 404 : 502,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function onRequestGet({request}) {
  const query = new URL(request.url);
  const url = query.searchParams.get("url");

  if (!url || new URL(url).hostname !== "bandcamp.com") {
    return new Response("Invalid url", { status: 400 });
  }

  const upstream = await fetch(url, {
    headers: { ...bandcampHeaders, "Accept": "text/html,application/xhtml+xml" },
  });
  if (!upstream.ok) {
    return errorResponse(upstream.status, `Bandcamp responded with ${upstream.status}`);
  }
  const htmlContent = await upstream.text();

  return new Response(htmlContent, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function onRequestPost({request}) {
  let body: any = await request.json();

  if (!body.url || new URL(body.url).hostname !== "bandcamp.com") {
    return new Response("Invalid url", { status: 400 });
  }

  const upstream = await fetch(body.url,
    {
      method: "POST",
      headers: {
        ...bandcampHeaders,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Origin": "https://bandcamp.com",
      },
      body: JSON.stringify({
        "count": body.count,
        "fan_id": body.fan_id,
        "older_than_token": body.older_than_token
      })
    });
  if (!upstream.ok) {
    return errorResponse(upstream.status, `Bandcamp responded with ${upstream.status}`);
  }
  const response: any = await upstream.json();

  // Bandcamp returns ~2 KB per item; the client only needs a few fields.
  const slim = {
    items: (response.items ?? []).map((i: any) => ({
      item_url: i.item_url,
      item_art_url: i.item_art_url,
      item_title: i.item_title,
      band_name: i.band_name,
      tralbum_id: i.tralbum_id,
      tralbum_type: i.tralbum_type,
    })),
    more_available: response.more_available,
    last_token: response.last_token,
  };

  return new Response(JSON.stringify(slim), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
