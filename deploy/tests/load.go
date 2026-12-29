// Guest only. No external interfaces. Check each response against its site's body.
package main

import (
	"crypto/tls"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

func main() {
	const clients, rounds = 12, 50
	var wg sync.WaitGroup
	var samples [clients * rounds]int
	start := time.Now()
	for i := 0; i < clients; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			id := i % 6
			host := fmt.Sprintf("s%d.localhost", id)
			client := http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{ServerName: host, InsecureSkipVerify: true}}}
			for j := 0; j < rounds; j++ {
				req, _ := http.NewRequest("GET", "https://127.0.0.1/", nil)
				req.Host = host
				t := time.Now()
				r, err := client.Do(req)
				if err != nil {
					fmt.Println(err)
					return
				}
				data, e := io.ReadAll(r.Body)
				r.Body.Close()
				if e != nil || r.StatusCode != 200 || string(data) != strings.Repeat(fmt.Sprint(id), 4096) {
					fmt.Println("bad response", host, r.StatusCode, len(data))
					return
				}
				samples[i*rounds+j] = int(time.Since(t).Microseconds())
			}
		}(i)
	}
	wg.Wait()
	seconds := time.Since(start).Seconds()
	sort.Ints(samples[:])
	n := sort.SearchInts(samples[:], 1)
	fmt.Printf("errors=%d successful=%d seconds=%.3f req/s=%.2f median_us=%d p95_us=%d\n", n, len(samples)-n, seconds, float64(len(samples)-n)/seconds, samples[300], samples[569])
	if n != 0 {
		os.Exit(1)
	}
}
