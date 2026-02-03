export async function onRequestGet({request}) {
  const query = new URL(request.url);
  const url = query.searchParams.get("url");

  var htmlContent: string;
  htmlContent = await fetch(url).then(res => res.text());

  return new Response(htmlContent, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function onRequestPost({request}) {
  let body = await request.json();
  
  let response = await fetch(body.url,
    {
      method: "POST",
      headers: {
      },
      
      body: JSON.stringify({
        "count": body.count,
        "fan_id": body.fan_id,
        "older_than_token": body.older_than_token
      })
    }).then(res => res.json())

  return new Response(JSON.stringify(response), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}