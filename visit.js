/* NexaPOS visitor count (owner, 2027-01-02). One small beacon per page opened, to the licence server, which counts
   people once a day per site for the admin dashboard's Website visitors card. No cookies, nothing kept in the browser,
   nothing about the person sent: only which site this is. The server keeps no address or browser details (it counts
   a hash made with a salt it deletes at the end of each day). The page names its site:
   <script src="/visit.js?v=1" data-site="website" defer></script>  (website, shop, pos or lite)
   Only on nexapos.cc itself, so local copies and previews never count. */
(function () {
  try {
    var me = document.currentScript;
    var site = me && me.getAttribute('data-site');
    var host = location.hostname;
    if (!site || !navigator.sendBeacon || (host !== 'nexapos.cc' && host !== 'www.nexapos.cc')) return;
    navigator.sendBeacon('https://license.nexapos.cc/index.php?action=visit',
      new Blob([JSON.stringify({ s: site })], { type: 'text/plain' }));
  } catch (e) { /* a count is never worth an error on the page */ }
})();
