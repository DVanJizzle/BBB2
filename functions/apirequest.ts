export const onRequest: PagesFunction = async (context) => {
  try {
    // Read requested URL
    const reqUrl = new URL(context.request.url);
    const target = reqUrl.searchParams.get("url");

    if (!target) {
      return new Response("Missing 'url' parameter", { status: 400 });
    }

    // Server-to-server request to Bandcamp
    const response = await fetch(target, {
      headers: {
        // Prevent Bandcamp anti-bot blocking
        "User-Agent": "Mozilla/5.0 (compatible; Cloudflare-Worker/1.0)",
        "Accept": "*/*"
      }
    });

    // Pass through the remote content but apply CORS
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("Content-Type") || "text/html",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET,OPTIONS"
      }
    });

  } catch (err: any) {
    return new Response("Proxy error: " + err.message, { status: 500 });
  }
};