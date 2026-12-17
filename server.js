const express = require('express');
const path = require('path');
const products = require('./products.json');

const app = express();

if (process.env.RENDER === 'true') {
    app.set('trust proxy', 1);
}

app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));

require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const { DatabaseSync } = require('node:sqlite');

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error('Set a SESSION_SECRET of at least 32 characters in .env');
}

fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const db = new DatabaseSync(path.join(__dirname, 'data', 'accounts.sqlite'));
db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cart_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
        UNIQUE(user_id, product_id)
    );
`);

// Read HTML forms and remember the signed-in account.
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use(session({
    name: 'lumiere.sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.RENDER === 'true',
        maxAge: 24 * 60 * 60 * 1000 }
}));

// Protect POST forms and expose login information to Pug.
app.use((req, res, next) => {
    if (!req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }
    res.locals.csrfToken = req.session.csrfToken;
    res.locals.cartCount = req.session.userId ? db.prepare(
        'SELECT COALESCE(SUM(quantity),0) AS count FROM cart_items WHERE user_id=?'
    ).get(req.session.userId).count : 0;
    res.locals.loggedIn = Boolean(req.session.userId);
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && req.body?._csrf !== req.session.csrfToken) {
        return res.status(403).send('Invalid form token. Refresh the page and try again.');
    }
    next();
});

function requireLogin(req, res, next) {
    if (!req.session.userId || !db.prepare('SELECT id FROM users WHERE id = ?').get(req.session.userId)) {
        delete req.session.userId;
        return res.redirect('/login.html');
    }
    next();
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });

// Registration
app.get('/register.html', (req, res) => res.render('register', { error: null }));
app.post('/register', authLimiter, async (req, res) => {
    const { name, email, password } = req.body || {};
    if (typeof name !== 'string' || typeof email !== 'string' ||
        typeof password !== 'string' || !name.trim() || name.length > 100 ||
        email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).render('register', { error: 'Enter valid details and a password of at least 12 characters (maximum 72 bytes).' });
    }
    const hash = await bcrypt.hash(password, 12);
    const result = db.prepare(`INSERT INTO users(name, email, password_hash)
        VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING`)
        .run(name.trim(), email.trim().toLowerCase(), hash);
    if (!result.changes) return res.status(409).render('register', { error: 'Unable to register with that email.' });
    res.redirect('/login.html');
});

// Login and logout
app.get('/login.html', (req, res) => {
    if (req.session.userId) return res.redirect('/profile.html');
    res.render('login', { error: null });
});
app.post('/login', authLimiter, async (req, res, next) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' ||
        email.length > 254 || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).render('login', { error: 'Invalid login details.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(401).render('login', { error: 'Incorrect email or password.' });
    }
    req.session.regenerate(err => {
        if (err) return next(err);
        req.session.userId = user.id;
        req.session.save(err => {
            if (err) return next(err);
            res.redirect('/profile.html');
        });
    });
});
app.post('/logout', requireLogin, (req, res, next) => {
    req.session.destroy(err => {
        if (err) return next(err);
        res.clearCookie('lumiere.sid', { path: '/' });
        res.redirect('/login.html');
    });
});

// Profile
app.get('/profile.html', requireLogin, (req, res) => {
    const user = db.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?').get(req.session.userId);
    res.render('profile', { user });
});

// Read a customer's saved cart and look up current prices in products.json.
function readCart(uid) {
    const saved = db.prepare('SELECT * FROM cart_items WHERE user_id = ? ORDER BY id').all(uid);
    const items = saved.map(row => {
        const product = products.find(p => String(p.id) === row.product_id);
        return product ? { ...product, cart_id: row.id, quantity: row.quantity,
            price_cents: Math.round(product.price * 100) } : null;
    }).filter(Boolean);
    const subtotal = items.reduce((sum, item) => sum + item.price_cents * item.quantity, 0);
    return { items, subtotal };
}

app.get('/cart.html', requireLogin, (req, res) => {
    res.render('cart', readCart(req.session.userId));
});

// Orders keep the price and product name at the time of purchase.
db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        total_cents INTEGER NOT NULL,
        checkout_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'Mock approved',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS order_items (
        order_id INTEGER NOT NULL REFERENCES orders(id),
        product_id TEXT NOT NULL,
        name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        price_cents INTEGER NOT NULL,
        PRIMARY KEY (order_id, product_id)
    );
`);

app.locals.money = cents => '$' + (cents / 100).toFixed(2);
app.get('/about.html', (req, res) => res.render('about'));
app.get('/faq.html', (req, res) => res.render('faq'));

function cartStamp(cart) {
    return crypto.createHash('sha256').update(JSON.stringify(cart)).digest('hex');
}

app.get('/checkout.html', requireLogin, (req, res) => {
    const cart = readCart(req.session.userId);
    if (!cart.items.length) return res.redirect('/cart.html');
    const key = crypto.randomUUID();
    req.session.checkout = { key, stamp: cartStamp(cart) };
    res.render('checkout', { ...cart, key, error: null });
});

app.post('/checkout', requireLogin, (req, res) => {
    const uid = req.session.userId;
    const { key, payment } = req.body;
    if (typeof key !== 'string') return res.sendStatus(400);
    const previous = db.prepare('SELECT id FROM orders WHERE user_id=? AND checkout_key=?').get(uid,key);
    if (previous) return res.redirect(303, '/orders/' + previous.id);
    const checkout = req.session.checkout;
    if (!checkout || key !== checkout.key) return res.redirect(303, '/cart.html');
    const cart = readCart(uid);
    if (!cart.items.length || checkout.stamp !== cartStamp(cart)) {
        return res.redirect(303, '/cart.html');
    }
    if (payment !== 'approved') {
        return res.status(422).render('checkout', { ...cart, key,
            error: 'Card declined. Your cart is saved. Try the sample card shown below.' });
    }
    // All database operations are synchronous on this single Node process.
    let id;
    db.exec('BEGIN IMMEDIATE');
    try {
        id = db.prepare('INSERT INTO orders(user_id,total_cents,checkout_key) VALUES (?,?,?)')
            .run(uid, cart.subtotal, key).lastInsertRowid;
        const add = db.prepare('INSERT INTO order_items(order_id,product_id,name,quantity,price_cents) VALUES (?,?,?,?,?)');
        for (const item of cart.items) {
            add.run(id, item.id, item.name, item.quantity, item.price_cents);
        }
        db.prepare('DELETE FROM cart_items WHERE user_id=?').run(uid);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
    delete req.session.checkout;
    res.redirect(303, '/orders/' + id);
});

app.get('/orders.html', requireLogin, (req, res) => {
    const orders = db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(req.session.userId);
    res.render('orders', { orders });
});

app.get('/orders/:id', requireLogin, (req, res) => {
    const order = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?')
        .get(req.params.id, req.session.userId);
    if (!order) return res.status(404).render('404');
    const items = db.prepare('SELECT * FROM order_items WHERE order_id=?').all(order.id);
    res.render('confirmation', { order, items, subtotal: order.total_cents });
});

function validQuantity(q) { return Number.isInteger(q) && q >= 1 && q <= 99; }
function validCartId(id) { return Number.isSafeInteger(id) && id > 0; }

app.post('/cart/add', requireLogin, (req, res) => {
    const productId = req.body?.productSlug;
    const quantity = Number(req.body?.quantity);
    if (typeof productId !== 'string' || !products.some(p => String(p.id) === productId)) {
        return res.status(404).render('404');
    }
    if (!validQuantity(quantity)) return res.status(400).send('Invalid quantity');
    const existing = db.prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ?')
        .get(req.session.userId, productId);
    const total = (existing?.quantity || 0) + quantity;
    if (total > 99) return res.status(400).send('Quantity limit exceeded');
    db.prepare(`INSERT INTO cart_items(user_id, product_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = excluded.quantity`)
        .run(req.session.userId, productId, total);
    if (req.get('Accept') === 'application/json') {
        const row = db.prepare('SELECT SUM(quantity) AS count FROM cart_items WHERE user_id=?')
            .get(req.session.userId);
        return res.json({ count: row.count, added: quantity });
    }
    // Without JavaScript, return to the product after the POST.
    res.redirect(303, '/products/' + encodeURIComponent(productId) + '.html?added=' + quantity);
});

app.post('/cart/update', requireLogin, (req, res) => {
    const id = Number(req.body?.cartId);
    const quantity = Number(req.body?.quantity);
    if (!validCartId(id) || !validQuantity(quantity)) return res.status(400).send('Invalid cart item or quantity');
    db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?')
        .run(quantity, id, req.session.userId);
    res.redirect('/cart.html');
});

app.post('/cart/remove', requireLogin, (req, res) => {
    const id = Number(req.body?.cartId);
    if (!validCartId(id)) return res.status(400).send('Invalid cart item');
    db.prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?').run(id, req.session.userId);
    res.redirect('/cart.html');
});
app.post('/cart/clear', requireLogin, (req, res) => {
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.session.userId);
    res.redirect('/cart.html');
});

// Keep existing .html links working with the dynamic routes, before static files.
app.get('/index.html', (req, res) => res.redirect('/'));
app.get(['/shop.html', '/search.html'], (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.redirect('/shop' + (q ? '?q=' + encodeURIComponent(q) : ''));
});

// Homepage
app.get('/', (req, res) => {
    res.render('index', { products });
});

// Shop page
app.get('/shop', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.toLowerCase().trim() : '';

    const filteredProducts = products.filter(product =>
        product.name.toLowerCase().includes(query) ||
        product.category.toLowerCase().includes(query) ||
        product.description.toLowerCase().includes(query)
    );

    res.render('shop', {
        products: filteredProducts,
        query: query
    });
});

// Individual product pages
app.get('/products/:id.html', (req, res) => {
    const product = products.find(p => p.id === req.params.id);

    if (!product) {
        return res.status(404).render('404');
    }

    const related = products.filter(p =>
        p.category === product.category &&
        p.id !== product.id
    ).slice(0, 4);

    const added = Number(req.query.added);
    res.render('product', { product, related, added: validQuantity(added) ? added : 0 });
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// Existing photos take priority. Use the preview art only when a photo is missing.
const fallback = path.join(__dirname, 'public', 'fallback');
for (const p of products) {
    app.get('/images/candles/' + p.image, (req, res) =>
        res.sendFile(path.join(fallback, 'candles', p.id + '.svg')));
}
for (const name of ['banner','gift-set','decorative','scented']) {
    app.get('/images/' + name + '.jpeg', (req, res) =>
        res.sendFile(path.join(fallback, name + '-placeholder.svg')));
}
app.use((req, res) => res.status(404).render('404'));

// Start server
const PORT = process.env.PORT || 3000;

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});
