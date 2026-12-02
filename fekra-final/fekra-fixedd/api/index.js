// Vercel entry point. Startup problems are logged (Vercel > Logs) and never shown to visitors.
export default async function handler(req, res) {
  try {
    const { default: app } = await import('../server/app.js');
    return app(req, res);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'The server could not start. Please try again later.' }));
  }
}
