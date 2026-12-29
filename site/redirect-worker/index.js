// Sends every old or alternate site address to outpost.computer, keeping the path and query.
export default {
    fetch(request) {
        const { pathname, search } = new URL(request.url);
        const target = new URL('https://outpost.computer');
        target.pathname = pathname;
        target.search = search;

        return Response.redirect(target.href, 301);
    },
};
