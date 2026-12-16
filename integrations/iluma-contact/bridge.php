<?php
declare(strict_types=1);

namespace Iluma\Contact;

const ENDPOINT = '/api/v1/integrations/website/leads';

function field($value, int $limit): ?string
{
    if (!is_string($value)) return null;
    $value = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $value) ?? '');
    if ($value === '') return null;
    // Keep at most $limit UTF-16 code units, including astral characters.
    preg_match_all('/./us', $value, $chars);
    $out = '';
    foreach ($chars[0] as $char) {
        $limit -= strlen($char) === 4 ? 2 : 1;
        if ($limit < 0) break;
        $out .= $char;
    }
    return $out ?: null;
}

function payload(array $form, array $services, string $goal, string $timeline): string
{
    $get = static fn($key, $length) => field($form[$key] ?? null, $length);
    $values = is_array($form['boost'] ?? null) ? $form['boost'] : [];
    $selected = array_intersect_key($services, array_flip(array_filter($values, 'is_string')));
    $boost = implode(', ', $selected);
    $email = $get('email', 254);
    $phone = $get('phone', 50);
    $name = $get('fullname', 160);
    if (!$name || !filter_var($email, FILTER_VALIDATE_EMAIL) || !$phone) {
        throw new \InvalidArgumentException('contact');
    }
    $link = $get('brand_link', 500);
    $url = $link ? parse_url($link) : false;
    $website = $url && isset($url['host']) && in_array(strtolower($url['scheme'] ?? ''), ['https','http'], true)
        && !isset($url['user']) && !isset($url['pass']) && filter_var($link,FILTER_VALIDATE_URL)
        ? preg_split('/[?#]/', $link)[0] : null;
    $referral = ($form['is_referral'] ?? '') === 'Yes';
    $brief = [];
    foreach ([
        'Υπηρεσίες' => $boost,
        'Στόχος' => $goal,
        'Έναρξη' => $timeline,
        'Καμπάνια' => $get('referred_by', 160),
        'MyRewards' => $get('myrewards_from', 160),
        'Δήλωση σύστασης' => $referral ? 'Ναι' : 'Όχι',
        'Δηλωμένο ΑΦΜ προς έλεγχο' => $referral ? $get('company_vat', 32) : null,
        'Δηλωμένη επωνυμία προς έλεγχο' => $referral ? $get('vies_company_name', 200) : null,
    ] as $label => $value) {
        if ($value && $value !== 'Δεν δόθηκε') $brief[] = $label.' — '.$value;
    }
    $data = [
        'submissionId' => bin2hex(random_bytes(16)),
        'submittedAt' => gmdate('Y-m-d\TH:i:s\Z'),
        'source' => 'iluma.gr', 'landingPage' => 'https://iluma.gr/contact/',
        'fullName' => $name, 'email' => $email, 'phone' => $phone,
        'city' => $get('city', 120), 'website' => $website,
        'companyName' => $referral ? $get('vies_company_name', 200) : null,
        'service' => field($boost, 160), 'projectDescription' => implode("\n", $brief),
    ];
    foreach (['source','medium','campaign','content','term'] as $tag) {
        $data['utm'.ucfirst($tag)] = $get('utm_'.$tag, 120);
    }
    return json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

function secret(string $file): string
{
    $key = trim((string)@file_get_contents(__DIR__.'/'.$file));
    if (!preg_match('/\A[a-f0-9]{64}\z/iD', $key)) throw new \RuntimeException('key');
    return hex2bin($key);
}

function headersFor(string $body, int $time): array
{
    $mac = hash_hmac('sha256', "POST\n".ENDPOINT."\n".$time."\n".$body, secret('city.key'));
    return ['Content-Type: application/json', 'X-City-Timestamp: '.$time, 'X-City-Signature: v1='.$mac];
}

function deliver(string $body): bool
{
    $ch = curl_init('https://city.iluma.gr'.ENDPOINT);
    curl_setopt_array($ch, [
        CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => headersFor($body, time()),
        CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_CONNECTTIMEOUT_MS => 700, CURLOPT_TIMEOUT_MS => 2000,
    ]);
    $response = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = is_string($response) ? json_decode($response, true) : null;
    return in_array($status, [200,201], true) && is_bool($data['created'] ?? null)
        && is_string($data['id'] ?? null) && $data['id'] !== '';
}

function enqueue(string $body): string
{
    $dir = __DIR__.'/queue';
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    $bytes = $nonce.sodium_crypto_secretbox($body, $nonce, secret('queue.key'));
    $file = $dir.'/'.bin2hex(random_bytes(16));
    $tmp = $file.'.tmp';
    if (file_put_contents($tmp, $bytes, LOCK_EX) !== strlen($bytes) || !chmod($tmp,0600)
        || !rename($tmp,$file.'.job')) {
        @unlink($tmp);
        throw new \RuntimeException('queue');
    }
    return $file.'.job';
}

function attempt(string $file, callable $send): bool
{
    $handle = @fopen($file,'rb');
    if (!$handle) return true;
    try {
        if (!flock($handle, LOCK_EX | LOCK_NB) || !is_file($file)) return true;
        $bytes = stream_get_contents($handle);
        $size = SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
        $body = sodium_crypto_secretbox_open(substr($bytes,$size), substr($bytes,0,$size), secret('queue.key'));
        if ($body !== false && $send($body)) return unlink($file);
        return false;
    } catch (\Throwable $e) {
        return false;
    } finally {
        fclose($handle);
    }
}

function submit(array $post, array $services, string $goal, string $timeline): void
{
    $file = enqueue(payload($post,$services,$goal,$timeline));
    if (!attempt($file, __NAMESPACE__.'\deliver')) error_log('CITY_CONTACT_QUEUED');
}
