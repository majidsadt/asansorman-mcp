import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const SITE = (process.env.SITE_URL || '').replace(/\/$/, '');
const CK = process.env.WC_CONSUMER_KEY || '';
const CS = process.env.WC_CONSUMER_SECRET || '';
const WP_USER = process.env.WP_USERNAME || '';
const WP_APP = process.env.WP_APP_PASSWORD || '';
const SHARED_SECRET = process.env.MCP_SECRET || '';

function wcAuth() {
  return `consumer_key=${encodeURIComponent(CK)}&consumer_secret=${encodeURIComponent(CS)}`;
}
function wpAuthHeader() {
  return 'Basic ' + Buffer.from(`${WP_USER}:${WP_APP}`).toString('base64');
}
function assertConfigured() {
  if (!SITE || !CK || !CS) {
    throw new Error('سرور هنوز پیکربندی نشده — متغیرهای محیطی SITE_URL / WC_CONSUMER_KEY / WC_CONSUMER_SECRET را در Railway تنظیم کنید.');
  }
}

const server = new McpServer({ name: 'asansorman-panel', version: '1.0.0' });

server.registerTool('search_products', {
  description: 'جست‌وجوی محصولات فروشگاه بر اساس نام یا بخشی از نام، برای پیدا کردن شناسه (id) و وضعیت فعلی محصول',
  inputSchema: { query: z.string().describe('نام یا بخشی از نام محصول، مثلاً: الکو') }
}, async ({ query }) => {
  assertConfigured();
  const res = await fetch(`${SITE}/wp-json/wc/v3/products?search=${encodeURIComponent(query)}&per_page=10&${wcAuth()}`);
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  const simplified = data.map(p => ({
    id: p.id, name: p.name, price: p.price, stock_status: p.stock_status,
    stock_quantity: p.stock_quantity, manage_stock: p.manage_stock
  }));
  return { content: [{ type: 'text', text: JSON.stringify(simplified, null, 2) }] };
});

server.registerTool('update_price', {
  description: 'تغییر قیمت یک محصول با استفاده از شناسه آن (ابتدا با search_products شناسه را پیدا کنید)',
  inputSchema: {
    product_id: z.number().describe('شناسه محصول'),
    new_price: z.string().describe('قیمت جدید به تومان، فقط عدد بدون کاما یا واحد')
  }
}, async ({ product_id, new_price }) => {
  assertConfigured();
  const res = await fetch(`${SITE}/wp-json/wc/v3/products/${product_id}?${wcAuth()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ regular_price: String(new_price) })
  });
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  return { content: [{ type: 'text', text: `قیمت «${data.name}» به ${data.regular_price} تومان تغییر کرد.` }] };
});

server.registerTool('update_stock', {
  description: 'تغییر تعداد موجودی و وضعیت موجود/ناموجود یک محصول',
  inputSchema: {
    product_id: z.number().describe('شناسه محصول'),
    stock_quantity: z.number().describe('تعداد موجودی جدید؛ صفر یعنی ناموجود')
  }
}, async ({ product_id, stock_quantity }) => {
  assertConfigured();
  const stock_status = stock_quantity > 0 ? 'instock' : 'outofstock';
  const res = await fetch(`${SITE}/wp-json/wc/v3/products/${product_id}?${wcAuth()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manage_stock: true, stock_quantity, stock_status })
  });
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  return { content: [{ type: 'text', text: `موجودی «${data.name}» به ${data.stock_quantity} عدد تغییر کرد (${data.stock_status === 'instock' ? 'موجود' : 'ناموجود'}).` }] };
});

server.registerTool('add_product', {
  description: 'افزودن یک محصول جدید ساده (simple product) به فروشگاه',
  inputSchema: {
    name: z.string().describe('نام محصول'),
    price: z.string().describe('قیمت به تومان، فقط عدد'),
    description: z.string().optional().describe('توضیح کوتاه محصول'),
    stock_quantity: z.number().optional().describe('تعداد موجودی اولیه'),
    category_name: z.string().optional().describe('نام دقیق دسته‌بندی موجود در سایت، اگر بود')
  }
}, async ({ name, price, description, stock_quantity, category_name }) => {
  assertConfigured();
  const payload = { name, type: 'simple', regular_price: price, short_description: description || '' };
  if (stock_quantity !== undefined) {
    payload.manage_stock = true;
    payload.stock_quantity = stock_quantity;
    payload.stock_status = stock_quantity > 0 ? 'instock' : 'outofstock';
  }
  if (category_name) {
    const catRes = await fetch(`${SITE}/wp-json/wc/v3/products/categories?search=${encodeURIComponent(category_name)}&${wcAuth()}`);
    if (catRes.ok) {
      const cats = await catRes.json();
      if (cats && cats.length) payload.categories = [{ id: cats[0].id }];
    }
  }
  const res = await fetch(`${SITE}/wp-json/wc/v3/products?${wcAuth()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  return { content: [{ type: 'text', text: `محصول «${data.name}» با شناسه ${data.id} ساخته شد.` }] };
});

server.registerTool('create_post', {
  description: 'انتشار یا ذخیره پیش‌نویس یک پست جدید در وبلاگ/اخبار سایت',
  inputSchema: {
    title: z.string().describe('عنوان پست'),
    content: z.string().describe('متن کامل پست'),
    status: z.enum(['publish', 'draft']).optional().describe('publish برای انتشار فوری، draft برای پیش‌نویس')
  }
}, async ({ title, content, status }) => {
  if (!SITE || !WP_USER || !WP_APP) {
    return { content: [{ type: 'text', text: 'برای انتشار پست باید WP_USERNAME و WP_APP_PASSWORD در تنظیمات سرور مقداردهی شده باشند.' }], isError: true };
  }
  const res = await fetch(`${SITE}/wp-json/wp/v2/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': wpAuthHeader() },
    body: JSON.stringify({ title, content, status: status || 'publish' })
  });
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  return { content: [{ type: 'text', text: `پست «${data.title.rendered}» با وضعیت ${data.status} ثبت شد.` }] };
});

server.registerTool('update_category_description', {
  description: 'ویرایش توضیحات یک دسته‌بندی محصول (Product Category Description) در فروشگاه',
  inputSchema: {
    category_name: z.string().describe('نام دقیق یا بخشی از نام دسته‌بندی، مثلاً: موتور آسانسور'),
    description: z.string().describe('متن جدید توضیحات دسته‌بندی')
  }
}, async ({ category_name, description }) => {
  assertConfigured();
  const searchRes = await fetch(`${SITE}/wp-json/wc/v3/products/categories?search=${encodeURIComponent(category_name)}&${wcAuth()}`);
  if (!searchRes.ok) return { content: [{ type: 'text', text: `خطای سرور: ${searchRes.status}` }], isError: true };
  const cats = await searchRes.json();
  if (!cats || !cats.length) {
    return { content: [{ type: 'text', text: `دسته‌بندی‌ای با نام «${category_name}» پیدا نشد.` }], isError: true };
  }
  const cat = cats[0];
  const res = await fetch(`${SITE}/wp-json/wc/v3/products/categories/${cat.id}?${wcAuth()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description })
  });
  if (!res.ok) return { content: [{ type: 'text', text: `خطای سرور: ${res.status}` }], isError: true };
  const data = await res.json();
  return { content: [{ type: 'text', text: `توضیحات دسته‌بندی «${data.name}» با موفقیت به‌روزرسانی شد.` }] };
});

const app = express();
app.use(express.json());

app.get('/', (req, res) => res.send('Asansorman MCP server is running.'));

app.post('/mcp', async (req, res) => {
  if (SHARED_SECRET) {
    const provided = req.headers['x-mcp-secret'];
    if (provided !== SHARED_SECRET) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
  }
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => transport.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'internal_error' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Asansorman MCP server running on port ${PORT}`));
