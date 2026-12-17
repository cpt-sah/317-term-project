const form = document.querySelector('form.payment');
const holder = document.querySelector('#holder');
const card = document.querySelector('#number');
const expiry = document.querySelector('#expiry');
const code = document.querySelector('#code');
const submitOrder = form.querySelector('.place-order');
const digits = value => value.replace(/\D/g, '');
submitOrder.disabled = false;
form.addEventListener('input', event => {
    const field = event.target;
    field.setCustomValidity('');
    if (field === card) card.value = digits(card.value).slice(0,16).replace(/(\d{4})(?=\d)/g, '$1 ');
    if (field === expiry) expiry.value = digits(expiry.value).slice(0,4).replace(/^(\d{2})(\d)/, '$1/$2');
    if (field === code) code.value = digits(code.value).slice(0,3);
});
document.querySelector('#fill-card').addEventListener('click', () => {
    holder.value = 'Alex Rivera';
    card.value = '4242 4242 4242 4242';
    expiry.value = '12/39';
    code.value = '123';
    for (const field of [holder,card,expiry,code]) field.setCustomValidity('');
});
form.addEventListener('submit', event => {
    const number = digits(card.value);
    const [month, year] = expiry.value.split('/').map(Number);
    const future = /^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry.value)
        && new Date(2000 + year, month, 1) > new Date();
    holder.setCustomValidity(holder.value.trim() ? '' : 'Enter a fictional name.');
    card.setCustomValidity(['4242424242424242','4000000000000002'].includes(number)
        ? '' : 'Use the sample card shown above.');
    expiry.setCustomValidity(future ? '' : 'Enter a valid future date, such as 12/39.');
    code.setCustomValidity(code.value === '123' ? '' : 'Use the sample CVV 123.');
    if (!form.reportValidity()) {
        event.preventDefault();
        return;
    }
    form.elements.payment.value = number === '4242424242424242' ? 'approved' : 'declined';
    for (const field of [holder,card,expiry,code]) field.value = '';
    submitOrder.disabled = true;
});
