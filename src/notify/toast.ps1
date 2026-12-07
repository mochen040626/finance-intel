# Show a Windows toast notification. Args: <title> <body>. ASCII-only for PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$title = [string]$args[0]
$body = [string]$args[1]
$safeTitle = [System.Security.SecurityElement]::Escape($title)
$safeBody = [System.Security.SecurityElement]::Escape($body)
$xmlText = "<toast><visual><binding template=""ToastGeneric""><text>$safeTitle</text><text>$safeBody</text></binding></visual></toast>"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($xmlText)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
$appId = 'Microsoft.Windows.PowerShell'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
