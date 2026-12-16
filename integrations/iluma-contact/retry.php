<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__.'/bridge.php';
$lock = fopen(__DIR__.'/queue.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) exit;
$jobs = glob(__DIR__.'/queue/*.job');
if ($jobs === false) exit(1);
usort($jobs, static fn($a,$b) => @filemtime($a) <=> @filemtime($b));
$sent = 0;
foreach (array_slice($jobs,0,20) as $file) {
    if (\Iluma\Contact\attempt($file,'Iluma\Contact\deliver')) $sent++;
    elseif (is_file($file)) touch($file);
}
$remaining = count(glob(__DIR__.'/queue/*.job'));
echo "Processed $sent, pending $remaining\n";
exit($remaining ? 1 : 0);
