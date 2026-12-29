/**
 * Google Ads → Thrive admin: daily spend sync.
 *
 * Sends each campaign's cost, clicks, impressions and conversions, per day,
 * for the last 7 days to the Campaigns page. Re-sending a day overwrites it,
 * so it's safe to run as often as you like.
 *
 * This runs inside Google Ads, not on the website:
 *   1. Google Ads → Tools → Bulk actions → Scripts → + (new script).
 *   2. Delete what's in the editor and paste this whole file.
 *   3. Replace PASTE_SECRET_HERE below with the ADS_SYNC_SECRET from Vercel.
 *      Do that in Google Ads only. Never save the real value in this file.
 *   4. Authorize it, click Preview, then Run. (Preview sends the data too.)
 *   5. On the Scripts list, set its Frequency to Daily.
 *
 * First run: to bring in older days, set DAYS to how many days ago the
 * campaigns started, run it once, then set it back to 7.
 */

var SECRET = 'PASTE_SECRET_HERE';
var ENDPOINT = 'https://thrivecreativestudios.org/api/ads/spend';
var DAYS = 7;

// Google Ads calls this.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function main() {
  if (SECRET === 'PASTE_SECRET_HERE') {
    throw new Error('Add the secret first: replace PASTE_SECRET_HERE at the top of this script.');
  }

  // Today and the days before it, in the account's own time zone.
  var zone = AdsApp.currentAccount().getTimeZone();
  var now = new Date();
  var day = function (daysAgo) {
    return Utilities.formatDate(new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000), zone, 'yyyy-MM-dd');
  };

  var report = AdsApp.report(
    'SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros, ' +
    'metrics.clicks, metrics.impressions, metrics.conversions ' +
    'FROM campaign ' +
    'WHERE segments.date BETWEEN "' + day(DAYS - 1) + '" AND "' + day(0) + '"'
  );

  var rows = [];
  var iterator = report.rows();
  while (iterator.hasNext()) {
    var row = iterator.next();
    rows.push({
      date: String(row['segments.date']),
      campaignId: String(row['campaign.id']),
      campaignName: String(row['campaign.name']),
      cost: number(row['metrics.cost_micros']) / 1000000,
      clicks: number(row['metrics.clicks']),
      impressions: number(row['metrics.impressions']),
      conversions: number(row['metrics.conversions'])
    });
  }

  var response = UrlFetchApp.fetch(ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Ads-Sync-Secret': SECRET },
    payload: JSON.stringify(rows),
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();

  if (code !== 200) {
    var hint = code === 401 ? ' The secret here and ADS_SYNC_SECRET in Vercel don\'t match.' : '';
    // Throwing marks the run as failed in Google Ads' script history.
    throw new Error('Spend sync failed (' + code + ').' + hint + ' ' + response.getContentText().slice(0, 300));
  }
  Logger.log('Spend sync worked: ' + rows.length + ' rows sent, ' + day(DAYS - 1) + ' to ' + day(0) + '.');
}

/** Report values can come back as text, with thousands separators. */
function number(value) {
  var n = Number(String(value).replace(/,/g, ''));
  return isNaN(n) ? 0 : n;
}
