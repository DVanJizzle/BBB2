export async function onRequestGet({request}) {
  const query = request.url;
  //const url = query.searchParams.get("url");

  var htmlContent: string;
  htmlContent = await fetch("https://bandcamp.com/" + "thedizzlingone" + "/wishlist").then(res => res.text());

  return new Response(htmlContent, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
