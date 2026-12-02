param(
  [switch]$Build,
  [switch]$SkipCorpus
)

$ErrorActionPreference = 'Stop'
$argsList = @('.\start-dev.mjs')
if ($Build) { $argsList += '--build' }
if ($SkipCorpus) { $argsList += '--skip-corpus' }

node @argsList
