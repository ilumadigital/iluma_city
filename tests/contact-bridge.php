<?php
declare(strict_types=1);
namespace Iluma\Contact;
if (PHP_SAPI !== 'cli') exit;
function check($ok) { if (!$ok) throw new \RuntimeException('Assertion failed at '.debug_backtrace()[0]['line']); }
function curl_init($url) { check($url === 'https://city.iluma.gr/api/v1/integrations/website/leads'); return 1; }
function curl_setopt_array($ch,$options) {
    check($options[CURLOPT_SSL_VERIFYPEER] && $options[CURLOPT_SSL_VERIFYHOST]===2 && !$options[CURLOPT_FOLLOWLOCATION]);
    $GLOBALS['body']=$options[CURLOPT_POSTFIELDS];
    $GLOBALS['headers']=$options[CURLOPT_HTTPHEADER];
}
function curl_exec($ch) { return $GLOBALS['reply'] ?? false; }
function curl_getinfo($ch,$key) {return 200;}
function curl_close($ch) {}
$private = $argv[1].'/private';
$index = $argv[1].'/public/contact/index.php';
file_put_contents($index, <<<'HANDLER'
<?php
$verify_url = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
if (false) curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);
if (!$responseData || !isset($responseData['success']) || !$responseData['success']) return;
$boost_map = ['Radio_Ads'=>'Ραδιοφωνική Διαφήμιση','ChatGPT_Ads'=>'ChatGPT Ads'];
$boost_selected=[];
foreach ($_POST['boost'] as $val) {
   $boost_selected[] = $boost_map[$val] ?? $val;
}
$main_goal = 'Πωλήσεις';
$timeline_map=['ASAP'=>'Άμεσα'];
$timeline = $timeline_map[$_POST['timeline'] ?? ''] ?? 'Δεν δόθηκε';
// --- Γ. ΚΑΤΑΣΚΕΥΗ HTML EMAILS ---
// --- Δ. MAILERLITE INTEGRATION ---
$ml++;
$mail->send();
$mail->send();
$redirect_url = defined('CONTACT_THANKYOU_URL') ? CONTACT_THANKYOU_URL : 'thank-you.php';
return; ?>
<input type="hidden" name="referred_by" value="">
HANDLER
);
$source=file_get_contents($index);
for ($i=0;$i<2;$i++) {
    exec(escapeshellarg(PHP_BINARY).' '.escapeshellarg($private.'/install.php').' '.escapeshellarg($index),$lines,$code);
    check($code===0);
}
check(file_get_contents(glob($private.'/*.backup')[0])===$source);
check(substr_count(file_get_contents($index),'ILUMA_CITY_CONTACT_V1')===1);
$mail=new class {public $count=0; function send() { $this->count++; }};
$ml=0;
$_POST=['fullname'=>'Δοκιμή','email'=>'client@example.test','phone'=>'1000','city'=>'Αθήνα',
    'is_referral'=>'Yes','company_vat'=>'000000000','vies_company_name'=>'Synthetic',
    'brand_link'=>'https://example.test/a?token=omit','utm_source'=>'test',
    'cf-turnstile-response'=>'omit','timeline'=>'ASAP','boost'=>['Radio_Ads','ChatGPT_Ads','<img>'],
    'myrewards_from'=>'Example','referred_by'=>'Spring'];
$responseData=['success'=>false];
include $index;
check(!$ml && !glob($private.'/queue/*.job'));
$responseData=['success'=>true];
include $index;
check(count($boost_selected)===2 && $ml===1 && $mail->count===2 && $redirect_url==='thank-you.php');
$jobs=glob($private.'/queue/*.job');
check(count($jobs)===1 && !str_contains(file_get_contents($jobs[0]),'client@example.test'));
$first=$GLOBALS['body'];
$key=secret('queue.key');
$sealed=file_get_contents($jobs[0]);
$expected=$argv[2] ?? 'aes-256-gcm';
check(queueCipher()===$expected);
if ($expected==='aes-256-gcm') {
    check(str_starts_with($sealed,GCM_HEADER));
    check(strlen($sealed)===strlen(GCM_HEADER)+28+strlen($first));
}
check(openJob($sealed,$key)===$first);
check(sealJob($first,$key)!==$sealed);
check(openJob($sealed,random_bytes(32))===false);
foreach ([0,16,28,strlen($sealed)-1] as $at) {
    $changed=$sealed;
    $changed[$at]=chr(ord($changed[$at])^1);
    check(openJob($changed,$key)===false);
}
foreach ([substr($sealed,0,25),substr($sealed,0,-1),$changed] as $invalid) {
    file_put_contents($jobs[0],$invalid);
    $called=false;
    check(!attempt($jobs[0],function() use (&$called) { $called=true; return true; }));
    check(!$called && is_file($jobs[0]));
}
file_put_contents($jobs[0],$sealed);
if (function_exists('sodium_crypto_secretbox')) {
    $nonce=random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    $legacy=$nonce.sodium_crypto_secretbox($first,$nonce,$key);
    check(openJob($legacy,$key)===$first);
}
fwrite(STDERR,"PASS $expected encryption, key isolation, integrity checks and retry preservation\n");
check(!str_contains($first,'omit') && !str_contains($first,'<img>'));
$GLOBALS['reply']='invalid';
check(!attempt($jobs[0],__NAMESPACE__.'\deliver'));
$GLOBALS['reply']='{"id":"demo","created":false}';
check(attempt($jobs[0],__NAMESPACE__.'\deliver'));
check($first===$GLOBALS['body'] && $mail->count===2 && $ml===1 && !glob($private.'/queue/*.job'));
echo json_encode([$first,$GLOBALS['headers']]);
