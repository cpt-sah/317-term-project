(() => {
    const menu = document.querySelector('#store-menu');
    const openButton = document.querySelector('#menu-open');
    const search = document.querySelector('#store-search');
    const trigger = document.querySelector('#search-open');
    const narrow = matchMedia('(max-width: 800px)');
    if (!menu || !menu.showModal) return;
    document.documentElement.classList.add('nav-ready');

    function showSearch(open) {
        search.classList.toggle('is-open', open);
        trigger.setAttribute('aria-expanded', String(open));
        if (open) search.querySelector('input').focus();
    }
    trigger.onclick = () => showSearch(!search.classList.contains('is-open'));
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && search.classList.contains('is-open')) {
            showSearch(false);
            trigger.focus();
        }
    });
    openButton.onclick = () => {
        showSearch(false);
        menu.showModal();
        openButton.setAttribute('aria-expanded', 'true');
        document.documentElement.classList.add('drawer-open');
    };
    document.querySelector('#menu-close').onclick = () => menu.close();
    menu.onclick = event => {
        if (event.target === menu && event.clientX >= menu.getBoundingClientRect().right) menu.close();
        if (event.target.closest('a')) menu.close();
    };
    menu.onclose = () => {
        openButton.setAttribute('aria-expanded', 'false');
        document.documentElement.classList.remove('drawer-open');
        if (narrow.matches) openButton.focus({preventScroll:true});
    };
    narrow.addEventListener('change', () => {
        if (menu.open) menu.close();
        showSearch(false);
    });
})();
