const express = require('express');
const path = require('path');
const products = require('./products.json');

const app = express();

app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));

// Homepage
app.get('/', (req, res) => {
    res.render('index', { products });
});

// Shop page
app.get('/shop', (req, res) => {
    const query = (req.query.q || '').toLowerCase().trim();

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
        return res.status(404).send('Product not found');
    }

    const related = products.filter(p =>
        p.category === product.category &&
        p.id !== product.id
    ).slice(0, 4);

    res.render('product', { product, related });
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// Start server
app.listen(3000, () => {
    console.log('http://localhost:3000');
});