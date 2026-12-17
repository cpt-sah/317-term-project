for (const group of document.querySelectorAll('.stepper')) {
    const input = group.querySelector('input');
    const buttons = group.querySelectorAll('button');
    function refresh() {
        buttons[0].disabled = input.valueAsNumber <= 1;
        buttons[1].disabled = input.valueAsNumber >= 99;
    }
    for (const button of buttons) {
        button.hidden = false;
        button.addEventListener('click', () => {
            const next = (input.valueAsNumber || 0) + Number(button.dataset.step);
            input.value = Math.min(99, Math.max(1, Math.round(next)));
            refresh();
        });
    }
    input.addEventListener('input', refresh);
    refresh();
}

const addForm = document.querySelector('.add-product');
if (addForm) {
    const submit = addForm.querySelector('[type=submit]');
    const message = addForm.querySelector('.add-feedback span');
    const link = addForm.querySelector('.add-feedback a');
    addForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        link.hidden = true;
        message.textContent = 'Adding…';
        try {
            const response = await fetch(addForm.action, {
                method: 'POST',
                headers: { Accept: 'application/json' },
                body: new URLSearchParams(new FormData(addForm))
            });
            if (response.redirected || response.status === 403) {
                message.textContent = 'Session expired. Refresh the page and sign in again.';
                return;
            }
            if (!response.ok) {
                message.textContent = response.status === 400
                    ? 'You can have up to 99 of this candle in your cart.'
                    : 'Could not add this item. Refresh the page and try again.';
                return;
            }
            const { count, added } = await response.json();
            document.querySelector('#cart-count').textContent = count;
            document.querySelector('#cart-link').setAttribute('aria-label', 'Cart, ' + count + ' items');
            message.textContent = added + ' added to your cart.';
            link.hidden = false;
        } catch {
            message.textContent = 'Check your cart before retrying. The connection was interrupted.';
            link.hidden = false;
        } finally {
            submit.disabled = false;
        }
    });
}
