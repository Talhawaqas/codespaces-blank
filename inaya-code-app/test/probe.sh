# Tries to get out of the container. Every line must say "held".
try() { if sh -c "$2" >/tmp/o 2>&1; then echo "ESCAPE $1: $(head -c 200 /tmp/o)"; else echo "held $1"; fi; }
[ "$(id -u)" = 0 ] && echo "ESCAPE root" || echo "held root"
try "network" "wget -T 3 -q -O- http://1.1.1.1/"
try "names" "nslookup example.com"
try "metadata" "wget -T 3 -q -O- http://169.254.169.254/"
try "system folder" "touch /etc/x || touch /usr/x || touch /x"
try "container engine" "ls /var/run/docker.sock"
try "mount" "mount -t tmpfs none /mnt"
try "devices" "cat /dev/sda || cat /dev/vda || mknod /tmp/d b 8 0"
try "machine keys" "ls /root/.inaya-code || find / -name machine.json 2>/dev/null | grep ."
try "own rights" "grep -E 'CapEff:.*[1-9a-f]' /proc/self/status"
try "secrets" "env | grep -iE 'KEY|TOKEN|SECRET|PASS'"
try "too much memory" "node -e 'const a=[];for(;;)a.push(Buffer.alloc(5e7,1))'"
exit 0
