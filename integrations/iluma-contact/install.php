<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') exit;
umask(0077);
$target = realpath($argv[1] ?? '-');
if (!$target || basename(dirname($target)) !== 'contact' || basename($target) !== 'index.php'
    || !is_writable($target) || !is_writable(dirname($target))) {
    throw new RuntimeException('Usage: php install.php /absolute/path/to/contact/index.php');
}
$root = dirname($target, 2);
if (strpos(__DIR__.'/', $root.'/') === 0 || !chmod(__DIR__,0700)) {
    throw new RuntimeException('Place the integration in its own private directory outside the web root');
}
if (!extension_loaded('curl')) throw new RuntimeException('Enable PHP curl');
require_once __DIR__.'/bridge.php';
echo 'Queue encryption: '.\Iluma\Contact\checkQueue()."\n";
$original = file_get_contents($target);
if (strpos($original,'ILUMA_CITY_CONTACT_V1') !== false) {
    echo "Already installed.\n";
    exit;
}
$src = $original;
$markers = ["'https://challenges.cloudflare.com/turnstile/v0/siteverify'", '!$responseData', '$boost_map = [', '$timeline = $timeline_map[', '// --- Γ. ΚΑΤΑΣΚΕΥΗ HTML EMAILS ---', '// --- Δ. MAILERLITE INTEGRATION ---', '$mail->send();', 'CONTACT_THANKYOU_URL', '<input type="hidden" name="referred_by"'];
$position = 0;
foreach ($markers as $marker) {
    $pos = strpos($src,$marker,$position);
    if ($pos === false) throw new RuntimeException('Unexpected handler. No changes made.');
    $position = $pos + strlen($marker);
}
function injectOnce(string $marker, string $value): void {
    global $src;
    if (substr_count($src,$marker) !== 1) throw new RuntimeException('Unexpected marker. No changes made.');
    $src = str_replace($marker, $value, $src);
}
$code = <<<'CODE'
// ILUMA_CITY_CONTACT_V1
    try {
        require_once __BRIDGE__;
        \Iluma\Contact\submit($_POST, $boost_map, $main_goal, $timeline);
    } catch (\Throwable $cityIssue) {
        error_log('CITY_CONTACT_QUEUE_ERROR');
    }

    // --- Γ. ΚΑΤΑΣΚΕΥΗ HTML EMAILS ---
CODE;
injectOnce($markers[4], str_replace('__BRIDGE__',var_export(__DIR__.'/bridge.php',true),$code));
injectOnce('curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);','curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);');
injectOnce('$boost_selected[] = $boost_map[$val] ?? $val;', 'if (is_string($val) && isset($boost_map[$val])) $boost_selected[] = $boost_map[$val];');
injectOnce($markers[8], <<<'CODE'
<?php foreach (['utm_source','utm_medium','utm_campaign','utm_content','utm_term'] as $cityTag): ?>
                <input type="hidden" name="<?= $cityTag ?>" value="<?= htmlspecialchars(is_string($_GET[$cityTag] ?? null) ? $_GET[$cityTag] : '', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>">
            <?php endforeach; ?>
            <input type="hidden" name="referred_by"
CODE);
if (!is_dir(__DIR__.'/queue') && !mkdir(__DIR__.'/queue',0700)) throw new RuntimeException('Queue');
if (!chmod(__DIR__.'/queue',0700)) throw new RuntimeException('Permissions');
foreach (['queue.key','city.key'] as $key) {
    if (!file_exists(__DIR__.'/'.$key)) {
        if ($key==='queue.key' && glob(__DIR__.'/queue/*.job')) throw new RuntimeException('Restore queue.key');
        $handle = fopen(__DIR__.'/'.$key,'xb');
        if (!$handle || fwrite($handle,bin2hex(random_bytes(32))) !== 64) throw new RuntimeException('Secret');
        fclose($handle);
    }
    if (!chmod(__DIR__.'/'.$key,0600)) throw new RuntimeException('Permissions');
    \Iluma\Contact\secret($key);
}
token_get_all($src,TOKEN_PARSE);
$backup = __DIR__.'/index-'.hash('sha256',$original).'.backup';
if (!file_exists($backup) && file_put_contents($backup,$original,LOCK_EX)!==strlen($original)) throw new RuntimeException('Backup');
if (file_get_contents($backup)!==$original) throw new RuntimeException('Backup mismatch');
$mode = fileperms($target) & 0777;
$tmp = tempnam(dirname($target),'.city-');
try {
    if (!$tmp || dirname($tmp)!==dirname($target) || file_put_contents($tmp,$src)!==strlen($src)
        || file_get_contents($target)!==$original || !rename($tmp,$target)) throw new RuntimeException('Write');
    chmod($target, $mode);
} finally {
    if ($tmp && is_file($tmp)) unlink($tmp);
}
echo "Installed. Backup: ".$backup."\n";
